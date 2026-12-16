import { QueryTypes, UniqueConstraintError } from 'sequelize';
import { sequelize } from '../../src/config/db';
import { migrator } from '../../src/db/migrator';
import { User, RefreshToken } from '../../src/models';

// Rollbacks target a migration by name (inclusive), not a number of steps,
// so adding a migration does not shift what each test rolls back.
const ADD_DUE_DATE_AND_PRIORITY = '20261110-02-add-task-due-date-and-priority.js';
const ADD_PROJECTS = '20261125-01-add-projects.js';
const ADD_TASK_STATUSES = '20261126-01-add-task-statuses.js';
const ADD_REFRESH_TOKENS = '20261216-01-add-refresh-tokens.js';

const columnsOf = async (table: string): Promise<string[]> =>
  Object.keys(await sequelize.getQueryInterface().describeTable(table));

// Depending on the dialect, showAllTables() returns names or { tableName } objects.
const tables = async (): Promise<string[]> => {
  const all = (await sequelize.getQueryInterface().showAllTables()) as Array<string | { tableName: string }>;
  return all.map((t) => (typeof t === 'string' ? t : t.tableName));
};

afterAll(async () => {
  await sequelize.close();
});

describe('Database migrations', () => {
  it('apply on an empty database', async () => {
    await migrator.up();

    expect(await migrator.pending()).toHaveLength(0);
    expect(await tables()).toEqual(
      expect.arrayContaining(['users', 'tasks', 'task_collaborators', 'projects', 'project_members', 'refresh_tokens']),
    );
    expect(await columnsOf('tasks')).toEqual(expect.arrayContaining(['priority', 'dueDate', 'projectId']));
    expect(await columnsOf('refresh_tokens')).toEqual(
      expect.arrayContaining(['id', 'userId', 'tokenHash', 'expiresAt', 'revokedAt', 'replacedById', 'createdAt', 'updatedAt']),
    );
  });

  it('can be fully rolled back and re-applied', async () => {
    await migrator.down({ to: 0 });

    expect(await tables()).not.toContain('tasks');

    await migrator.up();

    expect(await columnsOf('tasks')).toEqual(expect.arrayContaining(['priority', 'dueDate']));
  });

  it('rolling back the refresh tokens migration only removes the refresh_tokens table', async () => {
    await migrator.down({ to: ADD_REFRESH_TOKENS });

    expect(await tables()).not.toContain('refresh_tokens');
    expect(await tables()).toEqual(expect.arrayContaining(['users', 'tasks', 'projects', 'project_members']));
    expect(await columnsOf('tasks')).toContain('projectId');

    await migrator.up();

    expect(await tables()).toContain('refresh_tokens');
  });

  it('rolling back the task statuses migration moves the new statuses back to the closest old ones', async () => {
    const queryInterface = sequelize.getQueryInterface();
    const now = new Date();
    await queryInterface.bulkInsert('users', [
      { id: 1, name: 'Ann', email: 'ann@test.com', password: 'x', createdAt: now, updatedAt: now },
    ]);
    await queryInterface.bulkInsert(
      'tasks',
      ['backlog', 'todo', 'in-progress', 'in-review', 'done'].map((status) => ({
        title: status,
        status,
        userId: 1,
        createdAt: now,
        updatedAt: now,
      })),
    );

    await migrator.down({ to: ADD_TASK_STATUSES });

    const rows = await sequelize.query<{ title: string; status: string }>(
      'SELECT "title", "status" FROM "tasks" ORDER BY "id"',
      { type: QueryTypes.SELECT },
    );
    expect(rows).toEqual([
      { title: 'backlog', status: 'todo' },
      { title: 'todo', status: 'todo' },
      { title: 'in-progress', status: 'in-progress' },
      { title: 'in-review', status: 'in-progress' },
      { title: 'done', status: 'done' },
    ]);

    await migrator.up();
    await queryInterface.bulkDelete('tasks', {});
    await queryInterface.bulkDelete('users', {});
  });

  it('rolling back the projects migration also removes the projects', async () => {
    await migrator.down({ to: ADD_PROJECTS });

    expect(await tables()).not.toEqual(expect.arrayContaining(['projects']));
    expect(await tables()).not.toEqual(expect.arrayContaining(['project_members']));
    const columns = await columnsOf('tasks');
    expect(columns).not.toContain('projectId');
    expect(columns).toEqual(expect.arrayContaining(['title', 'priority', 'dueDate']));

    await migrator.up();

    expect(await tables()).toEqual(expect.arrayContaining(['projects', 'project_members']));
    expect(await columnsOf('tasks')).toContain('projectId');
  });

  it('rolling back the due date and priority migration also removes dueDate and priority', async () => {
    await migrator.down({ to: ADD_DUE_DATE_AND_PRIORITY });

    const columns = await columnsOf('tasks');
    expect(columns).not.toContain('priority');
    expect(columns).not.toContain('dueDate');
    expect(columns).toContain('title');

    await migrator.up();
  });
});

describe('refresh_tokens table', () => {
  it('refuses a duplicate hash, unlinks a deleted replacement and is emptied with its user', async () => {
    const user = await User.create({ name: 'Ann', email: 'ann@test.com', password: 'x' });
    const in7Days = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
    const first = await RefreshToken.create({ userId: user.id, tokenHash: 'hash-1', expiresAt: in7Days });
    const second = await RefreshToken.create({ userId: user.id, tokenHash: 'hash-2', expiresAt: in7Days });
    // Rotation: the first token is revoked and points to the one that replaced it.
    await first.update({ revokedAt: new Date(), replacedById: second.id });

    await expect(
      RefreshToken.create({ userId: user.id, tokenHash: 'hash-1', expiresAt: in7Days }),
    ).rejects.toBeInstanceOf(UniqueConstraintError);

    // Deleting the replacement keeps the old token (still revoked), without its link.
    await second.destroy();
    await first.reload();
    expect(first.replacedById).toBeNull();
    expect(first.revokedAt).toBeInstanceOf(Date);

    // Deleting the user deletes their tokens (ON DELETE CASCADE).
    await user.destroy();
    expect(await RefreshToken.count()).toBe(0);
  });
});
