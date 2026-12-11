import {
  accessSync,
  constants,
  existsSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { delimiter, dirname, join, resolve } from "node:path";
import {
  databasePath,
  ensureHome,
  konfabHome,
  loadConfig,
} from "../server/config.js";
import { generateToken } from "../server/domain/service.js";
import { createRuntime } from "../server/runtime.js";
import {
  exposedConnector,
  readClaude,
  readCodex,
  tokenFrom,
} from "./connector-config.js";
import {
  installConnectors,
  migrateProject,
  recover,
} from "./setup-connectors.js";
import { snapshot } from "./safe-config-files.js";
import { withLock } from "../server/settings-file.js";
import { runTelegramSetup } from "./telegram-setup.js";
import { setupGithubToken } from "../server/github-token.js";
import {
  allowRoomPosts,
  askBeforeRoomPosts,
  describeRoomPosts,
  keepOwnershipAfterSetup,
  ownsRoomPosts,
  roomPostsDeclined,
  roomPostsStatus,
  setRoomPostsDeclined,
} from "./room-posts.js";

/**
 * Codex's approval for Konfab's post_message. On by default (the lead's
 * choice): setup turns it on unless the lead chose to be asked
 * (`--ask-before-room-posts`, remembered) or Codex already has its own value.
 */
function roomPostsStep(codexPath: string, statePath: string) {
  if (args.includes("--ask-before-room-posts")) {
    setRoomPostsDeclined(statePath, true);
    console.log(askBeforeRoomPosts(codexPath, statePath));
    return;
  }
  if (args.includes("--allow-room-posts"))
    setRoomPostsDeclined(statePath, false);
  if (roomPostsDeclined(statePath)) {
    const status = roomPostsStatus(codexPath, statePath);
    if (status.kind !== "no_codex")
      console.log(
        `${describeRoomPosts(status)} (You chose to be asked; \`npm run setup -- --allow-room-posts\` changes that.)`,
      );
    return;
  }
  console.log(allowRoomPosts(codexPath, statePath));
}

const args = process.argv.slice(2);
if (args.includes("--telegram")) {
  try {
    if (!(await runTelegramSetup(args))) process.exitCode = 1;
  } catch (error) {
    console.error(
      error instanceof Error ? error.message : "Telegram setup failed.",
    );
    process.exitCode = 1;
  }
} else if (args.includes("--github-token")) {
  try {
    if (!(await setupGithubToken(args))) process.exitCode = 1;
  } catch (error) {
    console.error(
      error instanceof Error ? error.message : "Keychain setup failed.",
    );
    process.exitCode = 1;
  }
} else {
  const rotate = args.includes("--rotate");
  const home = konfabHome();
  ensureHome(home);
  const config = loadConfig(home);
  const { db, service } = createRuntime(databasePath(home), config);
  const paths = {
    codex: join(
      process.env.CODEX_HOME ?? join(homedir(), ".codex"),
      "config.toml",
    ),
    claude: process.env.CLAUDE_CONFIG_DIR
      ? join(process.env.CLAUDE_CONFIG_DIR, ".claude.json")
      : join(homedir(), ".claude.json"),
    antigravity: join(
      process.env.KONFAB_ANTIGRAVITY_HOME ?? join(homedir(), ".gemini"),
      "config",
      "mcp_config.json",
    ),
    journal: join(home, "connector-setup-journal.json"),
  };
  const bridge = resolve(import.meta.dirname, "../bridge/index.js");
  if (
    "antigravity" in config.agents &&
    (exposedConnector(paths.antigravity) ||
      exposedConnector(`${paths.antigravity}.bak`))
  )
    console.warn(
      "An Antigravity configuration or backup may expose a token; make it private or remove the backup.",
    );
  const nodePath =
    (process.env.PATH ?? "")
      .split(delimiter)
      .map((part) =>
        join(part || ".", process.platform === "win32" ? "node.exe" : "node"),
      )
      .find((candidate) => {
        try {
          accessSync(candidate, constants.X_OK);
          return realpathSync(candidate) === realpathSync(process.execPath);
        } catch {
          return false;
        }
      }) ?? process.execPath;
  if (nodePath === process.execPath)
    console.warn(
      "No stable Node path found on PATH; the recorded path may change after a Node upgrade.",
    );
  const url = `http://127.0.0.1:${config.server.port}`;

  try {
    const migration = args.indexOf("--migrate");
    if (migration !== -1) {
      if (args.filter((arg) => arg === "--migrate").length > 1)
        throw new Error("Use one --migrate project per command.");
      const project = args[migration + 1];
      if (!project || project.startsWith("--"))
        throw new Error("Provide a project directory after --migrate.");
      const backup = migrateProject(resolve(project));
      console.log(
        backup
          ? `Migrated project connector. Backup: ${backup}`
          : "No project connector to migrate.",
      );
    } else {
      const manual =
        args.includes("--manual") || config.connectors.install === "manual";
      if (!manual)
        recover(paths.journal, service, {
          [paths.codex]: paths.codex,
          [paths.claude]: paths.claude,
          [paths.antigravity]: paths.antigravity,
        });
      const candidates: Record<string, string[]> = {
        codex: [],
        claude: [],
        antigravity: [],
      };
      for (const id of ["claude", "codex", "antigravity"] as const) {
        if (manual) continue;
        const file = snapshot(paths[id]);
        if (file.contents === null) continue;
        const parsed =
          id === "codex"
            ? readCodex(file.contents)
            : readClaude(file.contents || "{}");
        const token = tokenFrom(
          parsed,
          id === "codex" ? "mcp_servers" : "mcpServers",
        );
        if (token) candidates[id]!.push(token);
      }
      const snippets = join(home, "app-setup.md");
      if (existsSync(snippets)) {
        const text = readFileSync(snippets, "utf8");
        for (const match of text.matchAll(
          /## (codex|claude|antigravity)\s+```(toml|json)\s+([\s\S]*?)```/g,
        )) {
          try {
            const id = match[1]!;
            const parsed =
              id === "codex" ? readCodex(match[3]!) : readClaude(match[3]!);
            const token = tokenFrom(
              parsed,
              id === "codex" ? "mcp_servers" : "mcpServers",
            );
            if (token) candidates[id]!.push(token);
          } catch {
            /* An old snippet may be malformed. */
          }
        }
      }
      const tokens: Record<string, string> = {};
      const changed: string[] = [];
      // Write an app's connector only where the app has left its own folder or
      // file, so setup never creates configuration for an app that isn't here.
      const present = {
        codex: existsSync(dirname(paths.codex)),
        claude:
          existsSync(paths.claude) ||
          existsSync(join(dirname(paths.claude), ".claude")),
        antigravity: existsSync(
          join(dirname(dirname(paths.antigravity)), "antigravity"),
        ),
      };
      const skipped: string[] = [];
      for (const id of ["claude", "codex", "antigravity"] as const) {
        if (!(id in config.agents)) continue;
        if (!manual && !present[id]) {
          skipped.push(id);
          continue;
        }
        const existing = candidates[id]!.find(
          (token) => service.authenticateAgent(token) === id,
        );
        if (rotate || !service.agentHasToken(id)) {
          tokens[id] = generateToken();
          changed.push(id);
        } else if (existing) tokens[id] = existing;
        else if (!manual)
          throw new Error(
            `Cannot recover the existing ${id} connector token. Restore its configuration or explicitly use --rotate.`,
          );
      }
      if (manual) {
        if (changed.length) {
          const sections = changed.map((id) => {
            const env = { KONFAB_URL: url, KONFAB_TOKEN: tokens[id] };
            return id === "codex"
              ? `## codex\n\n\`\`\`toml\n[mcp_servers.konfab]\ncommand = ${JSON.stringify(nodePath)}\nargs = [${JSON.stringify(bridge)}]\ntool_timeout_sec = 120\n\n[mcp_servers.konfab.env]\nKONFAB_URL = ${JSON.stringify(url)}\nKONFAB_TOKEN = ${JSON.stringify(tokens[id])}\n\`\`\`\n`
              : `## ${id}\n\n\`\`\`json\n${JSON.stringify({ mcpServers: { konfab: { command: nodePath, args: [bridge], env } } }, null, 2)}\n\`\`\`\n`;
          });
          writeFileSync(
            snippets,
            `# Konfab app configuration\n\nThese entries contain secret tokens. Do not commit them.\n\n${sections.join("\n")}`,
            { mode: 0o600 },
          );
          db.transaction(() => {
            for (const id of changed) service.setAgentToken(id, tokens[id]!);
          })();
          console.log(
            `Created ${changed.length} agent token(s). App configuration is in ${snippets}`,
          );
        } else console.log("All agents already have tokens; no changes made.");
      } else {
        // The page changes these files too; one writer at a time.
        await withLock(home, () => {
          const roomPostsState = join(home, "client-settings.json");
          const ownedText = ownsRoomPosts(paths.codex, roomPostsState)
            ? snapshot(paths.codex).contents
            : null;
          let codexWrite: { before: string | null; after: string } | undefined;
          const backups = installConnectors({
            onWrite: (path, before, after) => {
              if (path === paths.codex) codexWrite = { before, after };
            },
            paths,
            service,
            db,
            bridge,
            node: nodePath,
            url,
            tokens,
            changed,
          });
          console.log(
            "User-level connector setup complete. Reload the desktop clients to use changes.",
          );
          for (const id of skipped)
            console.log(
              `${id === "codex" ? "Codex" : id === "claude" ? "Claude Code" : "Antigravity"} not found; its connector was not written. Start the app once and run setup again, or use \`npm run setup -- --manual\` for the entry to add by hand.`,
            );
          for (const backup of backups) console.log(`Secret backup: ${backup}`);
          console.log(
            "Existing project connector entries are unchanged; migrate a known project only after verifying the user-level connection.",
          );
          if (ownedText !== null)
            keepOwnershipAfterSetup(
              paths.codex,
              roomPostsState,
              ownedText,
              codexWrite,
            );
          roomPostsStep(paths.codex, roomPostsState);
        });
      }
    }
  } catch (error) {
    console.error(
      error instanceof Error ? error.message : "Connector setup failed.",
    );
    process.exitCode = 1;
  } finally {
    db.close();
  }
}
