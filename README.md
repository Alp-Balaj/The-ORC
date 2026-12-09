<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./assets/header-dark.svg">
  <img src="./assets/header-light.svg" alt="The ORC: run Claude Code as a team. One coordinator per mission, workers in their own worktrees. Nothing reaches main until you say so." width="100%">
</picture>

The ORC is a desktop app for running **Claude Code missions**. You talk to one coordinator, it splits the work among **worker sessions in their own git worktrees**, and you can click into any of them and type.

Every session is a real, interactive `claude` in a terminal. The app connects them through its own **MCP server**, commits and merges their work, and leaves the last step to you.

### What it does

<table>
  <tr>
    <td width="50%" valign="top">
      <b>Missions you can watch</b><br><br>
      A live tree and feed show who is working, who is done and who needs you. Open any session to read along or steer it.
      <br><br>
      <sub><code>node-pty</code> <code>xterm.js</code> <code>React Flow</code></sub>
    </td>
    <td width="50%" valign="top">
      <b>Git the agents can't touch</b><br><br>
      Sessions are denied commit, merge and push. The app commits each worker's work, merges it, and hands conflicts to a merge agent.
      <br><br>
      <sub><code>git worktrees</code> <code>ORC branch</code></sub>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <b>Checks before main</b><br><br>
      A read-only Verifier compares each mission's diff with its brief. You can also approve the plan first, review the diff, or run a QA session.
      <br><br>
      <sub><code>Verifier</code> <code>QA</code> <code>plan check</code></sub>
    </td>
    <td width="50%" valign="top">
      <b>Work that continues without you</b><br><br>
      A backlog queue runs each task as its own mission. It pauses on problems or when your Claude plan usage gets high, and missions survive a restart.
      <br><br>
      <sub><code>queue</code> <code>autopilot</code> <code>resume</code></sub>
    </td>
  </tr>
</table>

### How a mission runs

1. **Brief it.** Start a mission in a repo and tell the coordinator what you want.
2. **It splits the work.** Each worker gets a task, a branch and a worktree.
3. **Workers report.** The app commits their work and merges it into the mission branch.
4. **The Verifier checks it.** Then the mission is integrated into the repo's ORC branch.
5. **You decide.** Merge to main and Push to GitHub wait for you.

When you start a mission, you choose how often it stops for you:

| Mode | What waits for you before it reaches the ORC branch |
| --- | --- |
| **No check** (default) | Nothing |
| **Plan check** | The coordinator's proposed split, before any worker starts |
| **Checkpointed** | The mission's diff |

### The MCP server

The app runs a small MCP server on `127.0.0.1`, and every session it launches is connected automatically. It has **18 tools**, and each role sees only its own.

| Role | What it does | Tools |
| --- | --- | ---: |
| **Coordinator** | Plans one mission and manages its workers | 10 |
| **Worker** | Writes code in its own worktree | 3 |
| **Merge agent** | Resolves a merge conflict | 3 |
| **QA** | Tests the mission's current work | 3 |
| **Main session** | Oversees all missions in one repo | 8 |

<details>
<summary><b>All 18 tools</b></summary>
<br>

| Tool | What it does | Who has it |
| --- | --- | --- |
| `propose_split` | Shows you the planned workers before any start | Coordinator |
| `spawn_agent` | Starts a worker on its own branch | Coordinator |
| `stop_agent` | Closes a worker that has finished | Coordinator |
| `run_qa` | Starts a session that tests the work | Coordinator |
| `integrate_mission` | Merges the mission into the ORC branch | Coordinator |
| `set_ready` | Holds or releases "Ready to integrate" | Coordinator |
| `suggest_rule` | Proposes a line for your global rules | Coordinator |
| `add_to_queue` | Adds tasks to the backlog | Coordinator |
| `report_done` | Says a task is finished | Worker, merge agent |
| `report_qa` | Ends a QA run with a verdict | QA |
| `ask_human` | Asks you a question | Everyone |
| `search_history` | Searches past missions and the docs | Everyone |
| `list_missions` | Shows missions and their sessions | Main session |
| `missions_summary` | Shows what waits on you, runs, or is done | Main session |
| `start_mission` | Starts a mission | Main session |
| `stop_mission` | Stops a mission, after you confirm | Main session |
| `merge_to_main` | Merges the ORC branch into main, after you confirm | Main session |
| `push` | Pushes to the remote, after you confirm | Main session |

You can turn off the usual confirmation for merging and pushing. Merging still asks if the Verifier failed a mission or QA hasn't passed.

</details>

<details>
<summary><b>How a call works</b></summary>
<br>

- **Identity.** Each launch gets a fresh random token, which tells the app who is calling. Requests without a valid token are refused, and so is anything sent from a web page.
- **Stateless.** Each call is one HTTP request with one JSON reply. The server keeps nothing between calls.
- **Late answers.** Plan approval, the Verifier and QA take time, so those tools reply at once and Claude ends its turn. The result arrives later as a message starting with `[The ORC]`.
- **Hooks.** Claude Code also reports events to `/hook` on the same port. That keeps each session's status current.

The server is in [`control-server.ts`](src/main/control-server.ts), and its handlers are connected in [`index.ts`](src/main/index.ts).

</details>

### Run it

You need [Claude Code](https://claude.com/claude-code) installed and signed in, plus Git, Node.js and pnpm 12. It runs on Linux and Windows 11; Windows also needs Git Bash.

```sh
pnpm install              # also rebuilds node-pty for Electron
pnpm dev                  # development window
scripts/orc-app.sh        # a stable copy of main for daily use
scripts/orc-app.sh update # move that copy to the latest local main
```

Only one ORC can use the app data at a time, so quit one before starting another.

<details>
<summary><b>Add it to your app menu</b></summary>
<br>

```sh
scripts/install-shortcut.sh                                              # Linux
powershell -ExecutionPolicy Bypass -File scripts\install-shortcut.ps1    # Windows
```

</details>

<details>
<summary><b>Merge and push to GitHub</b></summary>
<br>

**Once**

1. Install the [`gh` CLI](https://cli.github.com).
2. Connect GitHub on the Accounts screen. The app shows a device code and opens your browser. The token stays in `gh`, never in The ORC.
3. Give the repo a remote: `git remote add origin <url>`.

**For each mission**

1. Press **Integrate** to put its work on the repo's ORC branch.
2. Press **Merge to main** in the header, then confirm on the screen that opens.
3. Press **Push to GitHub**. It needs a remote and never force-pushes.

If the Push button is missing, the running app is an old build. Run `scripts/orc-app.sh update` and restart.

</details>

<details>
<summary><b>Checks</b></summary>
<br>

```sh
pnpm typecheck
pnpm build
tests/free.sh             # types, unit tests, hidden UI replay, crash recovery
```

The app tests need a throwaway Git repo at `~/Documents/Projects/orc-sandbox`. `tests/e2e.sh` and `tests/resume.sh` start real Claude sessions there and use your plan.

</details>

### Stack

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./assets/stack-dark.svg">
  <img src="./assets/stack-light.svg" alt="Stack. App: Electron 43, TypeScript, node-pty, xterm.js, electron-vite. UI: React 19, Tailwind 4, React Flow, Motion, shadcn/ui. Agents: Claude Code, MCP SDK, Zod, HTTP hooks, claude -p. Data: SQLite FTS5, BM25 search, JSON snapshots, Markdown notes. Ship: git worktrees, gh CLI, pnpm, Linux, Windows 11." width="100%">
</picture>

More detail: [the plan](docs/PLAN.md) · [design decisions](docs/adr) · [build history](docs/history)
