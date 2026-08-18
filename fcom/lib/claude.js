import { spawn } from 'node:child_process';

/**
 * Run local Claude Code headless (`claude -p`) and return its text result.
 * Large context (post JSON etc.) is piped via stdin; `prompt` carries instructions.
 */
export function runClaude(prompt, { stdinData = '', cwd = process.cwd(), readOnly = false, bin = 'claude', timeoutMs = 15 * 60 * 1000 } = {}) {
  return new Promise((resolve, reject) => {
    const args = ['-p', prompt, '--output-format', 'json'];
    if (readOnly) {
      args.push(
        '--allowedTools', 'Read,Grep,Glob',
        '--disallowedTools', 'Edit,Write,NotebookEdit,Bash,WebFetch,WebSearch,Task'
      );
    } else {
      // No tools needed (pure text triage) — forbid everything so it just answers.
      args.push('--disallowedTools', 'Read,Grep,Glob,Edit,Write,NotebookEdit,Bash,WebFetch,WebSearch,Task');
    }

    const child = spawn(bin, args, { cwd, stdio: ['pipe', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      reject(new Error(`claude call timed out after ${timeoutMs / 1000}s`));
    }, timeoutMs);

    child.stdout.on('data', (d) => (stdout += d));
    child.stderr.on('data', (d) => (stderr += d));
    child.on('error', (err) => {
      clearTimeout(timer);
      reject(new Error(`Failed to spawn ${bin}: ${err.message}`));
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code !== 0) {
        return reject(new Error(`claude exited ${code}: ${stderr.slice(0, 500) || stdout.slice(0, 500)}`));
      }
      try {
        const parsed = JSON.parse(stdout);
        if (parsed.is_error) return reject(new Error(`claude reported error: ${String(parsed.result).slice(0, 500)}`));
        resolve(parsed.result ?? '');
      } catch {
        // Fall back to raw stdout if output-format json ever changes shape.
        resolve(stdout);
      }
    });

    if (stdinData) child.stdin.write(stdinData);
    child.stdin.end();
  });
}

/** Extract the first JSON object/array from an LLM text reply (handles ```json fences). */
export function extractJson(text) {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  const candidate = fenced ? fenced[1] : text;
  const start = candidate.search(/[[{]/);
  if (start === -1) throw new Error(`No JSON found in claude reply: ${text.slice(0, 300)}`);
  const sliced = candidate.slice(start);
  // Walk back from the end until JSON.parse succeeds (tolerates trailing prose).
  for (let end = sliced.length; end > 0; end--) {
    const ch = sliced[end - 1];
    if (ch !== '}' && ch !== ']') continue;
    try {
      return JSON.parse(sliced.slice(0, end));
    } catch {
      // keep walking
    }
  }
  throw new Error(`Unparseable JSON in claude reply: ${text.slice(0, 300)}`);
}
