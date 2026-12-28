import { Op, type CreationAttributes } from 'sequelize';
import { Project, ProjectMember, User } from '../models';
import type { ProjectMemberRole } from '../models/ProjectMember';

// The only user columns a project response may carry: never the password hash.
const PUBLIC_USER_ATTRIBUTES = ['id', 'name', 'email'];

// LEFT JOIN users, on the project owner or on a membership's user.
const withOwner = { model: User, as: 'owner', attributes: PUBLIC_USER_ATTRIBUTES, required: false };
const withUser = { model: User, as: 'user', attributes: PUBLIC_USER_ATTRIBUTES, required: false };

// ---------- projects ----------

export const create = async (data: CreationAttributes<Project>): Promise<Project> => {
  const project = await Project.create(data);
  // Reload so the response always contains every column (description: null...).
  return project.reload();
};

export const findById = async (id: number): Promise<Project | null> => Project.findByPk(id);

// Same as findById plus the owner (LEFT JOIN users). Only for reads that show the owner:
// access checks keep using findById, without the join.
export const findByIdWithOwner = async (id: number): Promise<Project | null> =>
  Project.findByPk(id, { include: [withOwner] });

// Ids of every project the user owns or is a member of.
export const findAccessibleIds = async (userId: number): Promise<number[]> => {
  const [owned, memberships] = await Promise.all([
    Project.findAll({ where: { ownerId: userId }, attributes: ['id'] }),
    ProjectMember.findAll({ where: { userId }, attributes: ['projectId'] }),
  ]);
  return [...new Set([...owned.map((p) => p.id), ...memberships.map((m) => m.projectId)])];
};

// Projects the user owns or is a member of, newest first, each with its owner.
// belongsTo join: one row per project, so a future limit/offset stays simple.
export const findAllAccessible = async (userId: number): Promise<Project[]> => {
  const ids = await findAccessibleIds(userId);
  if (!ids.length) return [];
  return Project.findAll({
    where: { id: { [Op.in]: ids } },
    include: [withOwner],
    order: [['createdAt', 'DESC'], ['id', 'DESC']],
  });
};

export const update = async (id: number, data: Partial<CreationAttributes<Project>>): Promise<Project | null> => {
  const project = await Project.findByPk(id);
  if (!project) return null;
  return project.update(data);
};

export const remove = async (id: number): Promise<Project | null> => {
  const project = await Project.findByPk(id);
  if (!project) return null;
  await project.destroy();
  return project;
};

// ---------- members ----------

const findMember = (projectId: number, userId: number): Promise<ProjectMember | null> =>
  ProjectMember.findOne({ where: { projectId, userId } });

export const getMemberRole = async (projectId: number, userId: number): Promise<ProjectMemberRole | null> => {
  const member = await findMember(projectId, userId);
  return member ? member.role : null;
};

// Role of the user in each of the given projects (projects where the user is not a member are absent).
// Which of these projects userId owns, in one query.
export const findOwnedIds = async (projectIds: number[], userId: number): Promise<number[]> => {
  if (!projectIds.length) return [];
  const owned = await Project.findAll({ where: { ownerId: userId, id: { [Op.in]: projectIds } }, attributes: ['id'] });
  return owned.map((project) => project.id);
};

export const getMemberRoles = async (
  projectIds: number[],
  userId: number,
): Promise<Map<number, ProjectMemberRole>> => {
  if (!projectIds.length) return new Map();
  const members = await ProjectMember.findAll({ where: { userId, projectId: { [Op.in]: projectIds } } });
  return new Map(members.map((m) => [m.projectId, m.role]));
};

// Members with their user (LEFT JOIN users).
export const getMembers = async (projectId: number): Promise<ProjectMember[]> =>
  ProjectMember.findAll({ where: { projectId }, include: [withUser], order: [['id', 'ASC']] });

// Members of several projects, with their user, in one query (no query per project).
export const getMembersOfProjects = async (projectIds: number[]): Promise<ProjectMember[]> => {
  if (!projectIds.length) return [];
  return ProjectMember.findAll({
    where: { projectId: { [Op.in]: projectIds } },
    include: [withUser],
    order: [['id', 'ASC']],
  });
};

export const isMember = async (projectId: number, userId: number): Promise<boolean> =>
  (await findMember(projectId, userId)) !== null;

export const addMember = async (
  projectId: number,
  userId: number,
  role: ProjectMemberRole = 'viewer',
): Promise<ProjectMember> => ProjectMember.create({ projectId, userId, role });

export const updateMemberRole = async (
  projectId: number,
  userId: number,
  role: ProjectMemberRole,
): Promise<ProjectMember | null> => {
  const member = await findMember(projectId, userId);
  if (!member) return null;
  return member.update({ role });
};

export const removeMember = async (projectId: number, userId: number): Promise<ProjectMember | null> => {
  const member = await findMember(projectId, userId);
  if (!member) return null;
  await member.destroy();
  return member;
};
