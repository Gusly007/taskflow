import type { InferAttributes } from 'sequelize';
import * as projectRepository from '../repositories/projectRepository';
import * as userRepository from '../repositories/userRepository';
import { assertProjectAccess, type Id, type ProjectRole } from '../policies/projectPolicy';
import ApiError from '../utils/apiError';
import type { Project, ProjectMember } from '../models';
import type { ProjectMemberRole } from '../models/ProjectMember';

export interface CreateProjectInput {
  name: string;
  description?: string | null;
}

export type UpdateProjectInput = Partial<CreateProjectInput>;

// A project as the API sends it: its columns plus the role of the current user in it,
// so the front knows what to show (edit buttons, member management...).
// owner is only there when the project was loaded with it (list, getById).
export interface UserSummary {
  id: number;
  name: string;
  email: string;
}
// InferAttributes, not ReturnType<Project['toJSON']>: TypeScript picks toJSON's last overload,
// which returns object, so that type had no column at all.
export type ProjectWithRole = InferAttributes<Project> & { role: ProjectRole; owner?: UserSummary };

// A membership row with its user, as the members list and the projects list send it.
export type MemberWithUser = InferAttributes<ProjectMember> & { user?: UserSummary };

// The project, my role, its owner and its members: an item of the projects list (the cards' avatars)
// and the result of getWithMembers.
export type ProjectWithMembers = ProjectWithRole & { members: MemberWithUser[] };

// Plain objects (included associations kept: owner, user), typed with their columns.
const withRole = (project: Project, role: ProjectRole): ProjectWithRole => ({
  ...project.toJSON<InferAttributes<Project>>(),
  role,
});
const toMemberJson = (member: ProjectMember): MemberWithUser => member.toJSON<InferAttributes<ProjectMember>>();

// Only these fields can come from the client (never ownerId or id).
const pickWritable = (data: UpdateProjectInput): UpdateProjectInput => {
  const changes: UpdateProjectInput = {};
  if (data.name !== undefined) changes.name = data.name;
  if (data.description !== undefined) changes.description = data.description;
  return changes;
};

// ---------- projects ----------

export const create = async (ownerId: number, data: CreateProjectInput): Promise<ProjectWithRole> => {
  const project = await projectRepository.create({ ...pickWritable(data), name: data.name, ownerId });
  return withRole(project, 'owner');
};

// Projects the user owns or is a member of, each with the user's role, its owner and its members.
// Fixed number of queries whatever the number of projects: the projects (with their owner),
// then the members of all of them at once, grouped here by project.
export const list = async (userId: number): Promise<ProjectWithMembers[]> => {
  const projects = await projectRepository.findAllAccessible(userId);
  const members = await projectRepository.getMembersOfProjects(projects.map((p) => p.id));

  const membersByProject = new Map<number, ProjectMember[]>();
  for (const member of members) {
    const group = membersByProject.get(member.projectId) ?? [];
    group.push(member);
    membersByProject.set(member.projectId, group);
  }

  return projects.map((p) => {
    const projectMembers = membersByProject.get(p.id) ?? [];
    // My own membership row gives my role, so no separate role query is needed.
    const myRole = projectMembers.find((m) => m.userId === userId)?.role ?? 'viewer';
    return {
      ...withRole(p, p.ownerId === userId ? 'owner' : myRole),
      members: projectMembers.map(toMemberJson),
    };
  });
};

// The project with its owner's name and email (the owner is not in the members list).
export const getById = async (projectId: Id, userId: number): Promise<ProjectWithRole> => {
  const { project, role } = await assertProjectAccess(projectId, userId, 'viewer');
  const withOwner = await projectRepository.findByIdWithOwner(project.id);
  return withRole(withOwner ?? project, role);
};

// getById plus the members, in one call (not wired to a route yet).
// Access goes through assertProjectAccess like everything else: the owner is never a
// project_members row, so checking membership alone would shut the owner out (404).
export const getWithMembers = async (projectId: Id, userId: number): Promise<ProjectWithMembers> => {
  const { project, role } = await assertProjectAccess(projectId, userId, 'viewer');
  const [withOwner, members] = await Promise.all([
    projectRepository.findByIdWithOwner(project.id),
    projectRepository.getMembers(project.id),
  ]);
  return { ...withRole(withOwner ?? project, role), members: members.map(toMemberJson) };
};

export const update = async (
  projectId: Id,
  userId: number,
  data: UpdateProjectInput,
): Promise<ProjectWithRole | null> => {
  const { project } = await assertProjectAccess(projectId, userId, 'owner', 'Only the project owner can edit it');
  const updated = await projectRepository.update(project.id, pickWritable(data));
  return updated && withRole(updated, 'owner');
};

// The project's tasks are kept: they become personal tasks of their owners (projectId -> NULL).
export const remove = async (projectId: Id, userId: number): Promise<Project | null> => {
  const { project } = await assertProjectAccess(projectId, userId, 'owner', 'Only the project owner can delete it');
  return projectRepository.remove(project.id);
};

// ---------- members ----------

// Anyone in the project can see who else is in it. Outsiders get a 404.
export const getMembers = async (projectId: Id, userId: number): Promise<ProjectMember[]> => {
  const { project } = await assertProjectAccess(projectId, userId, 'viewer');
  return projectRepository.getMembers(project.id);
};

export const addMember = async (
  projectId: Id,
  ownerId: number,
  targetUserId: number,
  role: ProjectMemberRole = 'viewer',
): Promise<ProjectMember> => {
  const { project } = await assertProjectAccess(
    projectId,
    ownerId,
    'owner',
    'Only the project owner can add members',
  );
  if (project.ownerId === targetUserId) throw new ApiError(400, 'The owner is already part of the project');
  const targetUser = await userRepository.findById(targetUserId);
  if (!targetUser) throw new ApiError(404, 'User not found');
  if (await projectRepository.isMember(project.id, targetUserId)) {
    throw new ApiError(409, 'User is already a member of this project');
  }
  return projectRepository.addMember(project.id, targetUserId, role);
};

export const updateMemberRole = async (
  projectId: Id,
  ownerId: number,
  targetUserId: number,
  role: ProjectMemberRole,
): Promise<ProjectMember> => {
  const { project } = await assertProjectAccess(
    projectId,
    ownerId,
    'owner',
    'Only the project owner can change member roles',
  );
  const member = await projectRepository.updateMemberRole(project.id, targetUserId, role);
  if (!member) throw new ApiError(404, 'Member not found');
  return member;
};

// The owner can remove anyone; a member can remove themself (leave the project).
export const removeMember = async (projectId: Id, requesterId: number, targetUserId: number): Promise<void> => {
  const leaving = requesterId === targetUserId;
  const { project } = await assertProjectAccess(
    projectId,
    requesterId,
    leaving ? 'viewer' : 'owner',
    'Only the project owner can remove members',
  );
  if (project.ownerId === targetUserId) throw new ApiError(400, 'The owner cannot leave the project');
  const member = await projectRepository.removeMember(project.id, targetUserId);
  if (!member) throw new ApiError(404, 'Member not found');
};

