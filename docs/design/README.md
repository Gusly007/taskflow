# TaskFlow — target design

Mockup of where the web app is going: the features to build next, drawn on top of the current
look (Geist, amber accent, the status and priority icons of `web/`). It is the reference for the
upcoming work, one screen at a time. The data is the local demo workspace (Demo and Alice Martin,
3 projects, 17 tasks).

The screens marked **today** exist in the app. Everything else is still to build.

## Screens

### Access

| Sign in | Reset password |
|---|---|
| ![Sign in](screens/Login.png) | ![Reset password](screens/ForgotPassword.png) |

GitHub sign-in, a one-click demo account, and a password reset by email with a single-use link.

### Workspace

![Dashboard](screens/Main.png)

**Dashboard**: open, overdue, due-this-week and completed tasks, tasks by status, progress per
project, what needs attention, recent activity.

![Projects](screens/Projects.png)

**Projects**: owned and shared projects, with progress, status counts, members and your role.
The API already serves projects and members (`/api/projects`).

![Project board](screens/Board.png)

**Kanban board** per project, with drag and drop between the statuses (backlog → to do →
in progress → in review → done). Board, list and settings tabs.

### Task, team and account

![Task detail](screens/TaskDetail.png)

**Task detail**: comments with @mentions, history of changes, people with access and the role
they get it from. The task detail exists **today**; comments and history are new.

![Members and roles](screens/ProjectSettings.png)

**Members and roles**: invite by email, change a role, remove a member. The permissions table is
the one enforced by `src/policies/` (owner, editor, viewer).

![Account settings](screens/Profile.png)

**Account settings**: profile, sign-in methods (email, GitHub) and **active sessions**: each
sign-in has its own refresh token, and revoking one signs that device out.

![Search](screens/Search.png)

**Search (Ctrl+K)** across tasks, projects and comments, plus quick actions.

### Phone and dark theme

| Board on a phone | Task on a phone |
|---|---|
| ![Board on a phone](screens/BoardMobile.png) | ![Task on a phone](screens/TaskMobile.png) |

![Board, dark theme](screens/BoardDark.png)

The dark theme uses the dark palette of `web/app/globals.css`.

## Design notes

- Colors, font and icons come from `web/app/globals.css` and `web/features/tasks/components/`.
- The status colors are not used as chart colors: in-progress blue and in-review violet are too
  close for colorblind readers. Charts use one color, and each status keeps its icon and name.
- Not drawn yet: real-time notifications, the list view of a project, the General tab of the
  project settings, and the dark version of the other screens.

## Files

- `screens/`: a PNG of each screen.
- `source/`: the source of the design canvas (`canvas.json` and one `.dc.html` per screen, with
  `Sidebar.dc.html` shared by every desktop screen). These files are made for the Claude Design
  canvas and need its runtime to render; open the canvas to edit them, then export the screens
  again.
