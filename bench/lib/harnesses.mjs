// How each harness is driven headless for the benchmark, with the model held fixed.
//
// Every harness runs with an EMPTY config home of its own, so no user plugin, hook, skill or
// memory (fleetmates' own included) reaches the run: the benchmark measures the harness and the
// model, not whatever the operator has installed. The key comes from DEEPSEEK_API_KEY.
//
// Only Claude Code has been driven against DeepSeek before (docs/reference/deepseek.md). The Codex
// and OpenCode command lines follow DeepSeek's own integration guides and have not been run yet.
import { readFile } from 'node:fs/promises'
import path from 'node:path'

export const MODEL = 'deepseek-v4-pro'

const textOfEvent = (e) => (e?.type === 'text' ? (e.part?.text ?? e.text ?? null) : null)

// `finalMessage` returns null when the harness printed no agent message, only an error.
export const HARNESSES = {
  'claude-code': {
    bin: 'claude',
    argv: ({ prompt }) => ['-p', prompt, '--output-format', 'json', '--dangerously-skip-permissions', '--model', MODEL],
    env: ({ key, home }) => ({
      ANTHROPIC_BASE_URL: 'https://api.deepseek.com/anthropic',
      ANTHROPIC_AUTH_TOKEN: key,
      ANTHROPIC_API_KEY: '',
      ANTHROPIC_MODEL: MODEL,
      ANTHROPIC_SMALL_FAST_MODEL: MODEL,
      CLAUDE_CONFIG_DIR: home,
      CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
    }),
    finalMessage: async ({ stdout }) => {
      try {
        const r = JSON.parse(stdout.trim().split('\n').pop())
        return r.is_error ? null : String(r.result ?? '')
      } catch { return null }
    },
  },
  codex: {
    bin: 'codex',
    argv: ({ prompt, home }) => ['exec', '--skip-git-repo-check', '--dangerously-bypass-approvals-and-sandbox',
      '-m', MODEL,
      '-c', 'model_provider="deepseek"',
      '-c', 'model_providers.deepseek.name="deepseek"',
      '-c', 'model_providers.deepseek.base_url="https://api.deepseek.com/"',
      '-c', 'model_providers.deepseek.wire_api="responses"',
      '-c', 'model_providers.deepseek.env_key="DEEPSEEK_API_KEY"',
      '--output-last-message', path.join(home, 'last-message.txt'),
      prompt],
    env: ({ key, home }) => ({ DEEPSEEK_API_KEY: key, CODEX_HOME: home }),
    finalMessage: async ({ home }) => {
      try { return await readFile(path.join(home, 'last-message.txt'), 'utf8') } catch { return null }
    },
  },
  opencode: {
    bin: 'opencode',
    argv: ({ prompt }) => ['run', '--format', 'json', '-m', `deepseek/${MODEL}`, prompt],
    env: ({ key, home }) => ({
      DEEPSEEK_API_KEY: key,
      XDG_CONFIG_HOME: path.join(home, 'config'),
      XDG_DATA_HOME: path.join(home, 'data'),
      XDG_STATE_HOME: path.join(home, 'state'),
      XDG_CACHE_HOME: path.join(home, 'cache'),
    }),
    finalMessage: async ({ stdout }) => {
      let last = null
      for (const line of stdout.split('\n')) {
        let e
        try { e = JSON.parse(line) } catch { continue /* not an event */ }
        if (e?.type === 'error') last = null
        else last = textOfEvent(e) ?? last
      }
      return last
    },
  },
}
