/**
 * Reply bodies taken from the examples Anthropic publishes in its documentation.
 * None of them was captured from a live call. Each one names its source pages,
 * the date they were read, and every field that differs from the published text.
 */
export interface PublishedExample<T> {
  sources: string[];
  readOn: string;
  edits: string[];
  body: T;
}

const DOCS = 'https://platform.claude.com/docs/en';
const READ_ON = '2026-12-25';

export const plainReply: PublishedExample<Record<string, unknown>> = {
  sources: [
    `${DOCS}/build-with-claude/working-with-messages`,
    `${DOCS}/build-with-claude/prompt-caching`,
  ],
  readOn: READ_ON,
  edits: [
    'model: claude-opus-5-6 changed to claude-sonnet-5-6',
    'usage: replaced as a whole with the usage example from the prompt caching page',
  ],
  body: {
    id: 'msg_01XFDUDYJgAACzvnptvVoYEL',
    type: 'message',
    role: 'assistant',
    content: [{ type: 'text', text: 'Hello!' }],
    model: 'claude-sonnet-5-6',
    stop_reason: 'end_turn',
    stop_sequence: null,
    usage: {
      input_tokens: 2048,
      cache_read_input_tokens: 1800,
      cache_creation_input_tokens: 248,
      output_tokens: 503,
      cache_creation: {
        ephemeral_5m_input_tokens: 148,
        ephemeral_1h_input_tokens: 100,
      },
    },
  },
};

export const thinkingReply: PublishedExample<Record<string, unknown>> = {
  sources: [
    `${DOCS}/build-with-claude/handling-stop-reasons`,
    `${DOCS}/build-with-claude/thinking/reference/blocks`,
  ],
  readOn: READ_ON,
  edits: [
    'model: added, the published example has none',
    'content: a thinking block added first, with the thinking text and signature of the streamed example on the thinking blocks page',
  ],
  body: {
    id: 'msg_01234',
    type: 'message',
    role: 'assistant',
    model: 'claude-sonnet-5-6',
    content: [
      {
        type: 'thinking',
        thinking: 'Compare both orders, then add tax.',
        signature: 'EqQBCgIYAhIM1gbcDa9GJwZA2b...',
      },
      { type: 'text', text: "Here's the answer to your question..." },
    ],
    stop_reason: 'end_turn',
    stop_sequence: null,
    stop_details: null,
    usage: { input_tokens: 100, output_tokens: 50 },
  },
};

export const tokenLimitReply: PublishedExample<Record<string, unknown>> = {
  sources: [`${DOCS}/build-with-claude/working-with-messages`],
  readOn: READ_ON,
  edits: ['model: claude-opus-4-5-20251101 changed to claude-sonnet-5-6'],
  body: {
    id: 'msg_01Q8Faay6S7QPTvEUUQARt7h',
    type: 'message',
    role: 'assistant',
    content: [{ type: 'text', text: 'C' }],
    model: 'claude-sonnet-5-6',
    stop_reason: 'max_tokens',
    stop_sequence: null,
    usage: { input_tokens: 42, output_tokens: 1 },
  },
};

export const toolUseReply: PublishedExample<Record<string, unknown>> = {
  sources: [
    `${DOCS}/agents-and-tools/tool-use/handle-tool-calls`,
    `${DOCS}/build-with-claude/streaming`,
  ],
  readOn: READ_ON,
  edits: [
    'model: claude-opus-5-6 changed to claude-sonnet-5-6',
    'type: added, the published example has none',
    'stop_sequence: added, the published example has none',
    'usage: added, with the token counts of the streamed tool use example on the streaming page',
  ],
  body: {
    id: 'msg_01Aq9w938a90dw8q',
    type: 'message',
    model: 'claude-sonnet-5-6',
    stop_reason: 'tool_use',
    stop_sequence: null,
    role: 'assistant',
    content: [
      {
        type: 'text',
        text: "I'll check the current weather in San Francisco for you.",
      },
      {
        type: 'tool_use',
        id: 'toolu_01A09q90qw90lq917835lq9',
        name: 'get_weather',
        input: { location: 'San Francisco, CA', unit: 'celsius' },
      },
    ],
    usage: { input_tokens: 472, output_tokens: 89 },
  },
};

export const streamedReply: PublishedExample<string> = {
  sources: [`${DOCS}/build-with-claude/streaming`],
  readOn: READ_ON,
  edits: [
    'message_start message.model: claude-opus-5-6 changed to claude-sonnet-5-6',
  ],
  body: `event: message_start
data: {"type": "message_start", "message": {"id": "msg_1nZdL29xx5MUA1yADyHTEsnR8uuvGzszyY", "type": "message", "role": "assistant", "content": [], "model": "claude-sonnet-5-6", "stop_reason": null, "stop_sequence": null, "usage": {"input_tokens": 25, "output_tokens": 1}}}

event: content_block_start
data: {"type": "content_block_start", "index": 0, "content_block": {"type": "text", "text": ""}}

event: ping
data: {"type": "ping"}

event: content_block_delta
data: {"type": "content_block_delta", "index": 0, "delta": {"type": "text_delta", "text": "Hello"}}

event: content_block_delta
data: {"type": "content_block_delta", "index": 0, "delta": {"type": "text_delta", "text": "!"}}

event: content_block_stop
data: {"type": "content_block_stop", "index": 0}

event: message_delta
data: {"type": "message_delta", "delta": {"stop_reason": "end_turn", "stop_sequence":null}, "usage": {"output_tokens": 15}}

event: message_stop
data: {"type": "message_stop"}

`,
};

export const listedModel: PublishedExample<Record<string, unknown>> = {
  sources: [`${DOCS}/api/models/list`],
  readOn: READ_ON,
  edits: [
    'capabilities: replaced with null, which the API allows',
    'id, display_name and created_at: set by each test, with invented dates',
  ],
  body: {
    id: 'claude-opus-5-5',
    capabilities: null,
    created_at: '2026-09-21T00:00:00Z',
    deprecated_at: '2019-12-27T18:11:19.117Z',
    display_name: 'Claude Opus 5.5',
    lifecycle: 'active',
    line: 'opus',
    max_input_tokens: 0,
    max_tokens: 0,
    retires_at: '2019-12-27T18:11:19.117Z',
    type: 'model',
  },
};

export const errorReply: PublishedExample<{
  type: string;
  error: { type: string; message: string };
  request_id: string;
}> = {
  sources: [`${DOCS}/api/errors`],
  readOn: READ_ON,
  edits: [
    'error.type and error.message: set by the fake server for each error',
  ],
  body: {
    type: 'error',
    error: {
      type: 'not_found_error',
      message: 'The requested resource could not be found.',
    },
    request_id: 'req_011CSHoEeqs5C35K2UUqR7Fy',
  },
};
