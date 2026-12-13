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
export async function runTimed(cmd: string[], cwd: string, timeout: number, extraEnv: Record<string,string> = {}, stream = false): Promise<{exit:number, emptyNotice:boolean}> {
  const { spawn } = await import("node:child_process");
  return new Promise((resolve, reject) => {
    const child = spawn(cmd[0], cmd.slice(1), {
      cwd, shell: false, detached: process.platform !== "win32", stdio: ["ignore","pipe",stream ? "inherit" : "ignore"],
      env: { ...process.env, ...extraEnv, CI: "true", NO_COLOR: "1" },
    });
    if (stream) child.stdout.pipe(process.stderr, { end: false });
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

/** Size-framed Git output. Decode each blob only after splitting on byte lengths. */
export function gitBlobs(cwd:string,ids:string[],strict=false):string[]{
 if(!ids.length)return [];
 if(ids.some(id=>!/^([0-9a-f]{40}|[0-9a-f]{64})$/.test(id)))throw Error("Invalid blob ID");
 const result=nodeSpawnSync("git",["cat-file","--batch"],{cwd,input:ids.join("\n")+"\n",maxBuffer:64*1024*1024});
 if(result.status!==0||result.error)throw Error("Cannot read Git blobs within the batch limit");
 const data=result.stdout;
 let pos=0;
 return ids.map(id=>{
   const nl=data.indexOf(10,pos);
   const header=data.toString("ascii",pos,nl).split(" ");
   const size=Number(header[2]);
   if(nl<0||header[0]!==id||header[1]!=="blob"||!Number.isSafeInteger(size)||size<0||size>8*1024*1024||data[nl+1+size]!==10)throw Error("Invalid or oversized Git blob");
   pos=nl+size+2;
   return strict?new TextDecoder("utf-8",{fatal:true,ignoreBOM:true}).decode(data.subarray(nl+1,pos-1)):data.toString("utf8",nl+1,pos-1);
 });
}
