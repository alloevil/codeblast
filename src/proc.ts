/**
 * 子进程与自调用：node:child_process 在 bun / node 下行为一致，替代 Bun.spawnSync。
 */
import { spawnSync as nodeSpawnSync } from "node:child_process";

export interface SpawnResult { exitCode: number; stdout: string; stderr: string }

export function spawnSync(
  cmd: string[],
  opts: { cwd?: string; input?: string; maxBuffer?: number } = {},
): SpawnResult {
  const p = nodeSpawnSync(cmd[0], cmd.slice(1), {
    cwd: opts.cwd,
    input: opts.input,
    maxBuffer: opts.maxBuffer ?? 64 * 1024 * 1024,
    encoding: "utf8",
  });
  if (p.error) return { exitCode: 127, stdout: p.stdout ?? "", stderr: p.error.message };
  return { exitCode: p.status ?? 1, stdout: p.stdout ?? "", stderr: p.stderr ?? "" };
}

/** 透传 stdio 运行，用于 demo 之外无需捕获输出的场景。 */
export function spawnInherit(cmd: string[], cwd?: string): number {
  const p = nodeSpawnSync(cmd[0], cmd.slice(1), { cwd, stdio: "inherit" });
  return p.status ?? 1;
}

/**
 * 以同一运行时、同一入口再启动一个 codeblast 子命令：
 * `bun src/bin.ts index …` 或 `node dist/bin.js index …` 都成立。
 * 子命令（change / pr-comment / demo）需要独立进程建图——tsc Program 内存隔离，且复用 index 的全部逻辑。
 */
export function selfCommand(cmd: string, ...args: string[]): string[] {
  return [process.execPath, process.argv[1], cmd, ...args];
}

/** Bounded, non-interactive command. Keep arbitrary runner output out of audit reports. */
export async function runTimed(cmd: string[], cwd: string, timeout: number): Promise<{exit:number, emptyNotice:boolean}> {
  const { spawn } = await import("node:child_process");
  return new Promise((resolve, reject) => {
    const child = spawn(cmd[0], cmd.slice(1), {
      cwd, shell: false, detached: process.platform !== "win32", stdio: ["ignore","pipe","ignore"],
      env: { ...process.env, CI: "true", NO_COLOR: "1" },
    });
    // Vitest 2.1.9 omits the JSON file on empty selection. Keep only a bounded exact marker.
    let notice = "";
    child.stdout.on("data", (chunk:Buffer) => {
      if (notice.length < 128) notice += chunk.subarray(0,128).toString();
    });
    let expired = false;
    const timer = setTimeout(() => {
      expired = true;
      if (child.pid && process.platform !== "win32") {
        try { process.kill(-child.pid, "SIGKILL"); } catch { child.kill("SIGKILL"); }
      } else child.kill("SIGKILL");
    }, timeout);
    child.once("error", err => { clearTimeout(timer); reject(err); });
    child.once("close", (code, signal) => {
      clearTimeout(timer);
      if (expired || code == null) reject(new Error(expired ? "Vitest timed out" : "Vitest interrupted: " + signal));
      else resolve({exit:code,emptyNotice:notice.trim()==="No test files found, exiting with code 0"});
    });
  });
}
