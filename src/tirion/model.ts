import type { ModelProvider } from '@future-agi/omega-core';
import { scriptedModel } from '@future-agi/omega-core/testing';
import type { Config } from '../core/config.js';
import { createWorker, type Worker } from './worker.js';

export function createModel(config: Config, options: {
  worker?: Worker;
  turns?: Parameters<typeof scriptedModel>[0]['turns'];
} = {}): ModelProvider {
  if (config.model === 'scripted') return scriptedModel({ turns: options.turns ?? ['[]', 'No changes.'] });
  const run = options.worker ?? createWorker(config.tirion);
  return {
    id: 'tirion', supports: ['text'],
    async generate({ messages, tools, signal }) {
      if (tools.length) throw new Error('Tirion ask does not support Omega tools');
      const prompt = messages.map(({ role, content }) => {
        const text = typeof content === 'string' ? content : content.map(part => {
          if (part.type !== 'text') throw new Error('Tirion ask requires text');
          return part.text;
        }).join('\n');
        return `${role}: ${text}`;
      }).join('\n\n');
      const response = await run({ mode: 'ask', cwd: config.target, prompt, signal });
      if (response.status !== 'ok' || !response.text.trim()) {
        throw new Error(`Tirion ask: ${response.status === 'ok' ? 'empty answer' : response.status}`);
      }
      const turn = response.usage?.turn;
      return {
        content: response.text,
        usage: turn && {
          inputTokens: turn.input_tokens ?? undefined,
          outputTokens: turn.output_tokens ?? undefined,
          reasoningTokens: turn.reasoning_output_tokens ?? undefined,
        },
      };
    },
  };
}
