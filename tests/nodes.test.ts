import {
  AIMessage,
  HumanMessage,
  type BaseMessage,
} from '@langchain/core/messages';
import { DynamicStructuredTool } from '@langchain/core/tools';
import type { ChatAnthropic } from '@langchain/anthropic';
import type {
  IExecuteFunctions,
  ILoadOptionsFunctions,
  ISupplyDataFunctions,
} from 'n8n-workflow';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.hoisted(() => {
  process.env.REVENIUM_LOG_LEVEL = 'CRITICAL';
});

import { ReveniumAnthropicAIAgent } from '../nodes/ReveniumAIAgent/ReveniumAIAgent.node.js';
import { ReveniumAnthropicChatModel } from '../nodes/ReveniumAnthropicChatModel/ReveniumAnthropicChatModel.node.js';
import { FALLBACK_MODELS } from '../src/constants/constants.js';

import {
  errorReply,
  listedModel,
  plainReply,
  streamedReply,
  thinkingReply,
  tokenLimitReply,
  toolUseReply,
} from './fixtures/anthropic-replies.js';
import {
  createMockExecuteFunctions,
  createMockSupplyDataFunctions,
  mockReveniumCredentials,
} from './integration/setup.js';

const CURRENT_MODEL = 'claude-sonnet-5-6';
const SERVED_MODELS = [
  'claude-opus-5-6',
  'claude-sonnet-5-6',
  'claude-fable-5-2',
  'claude-haiku-5-5',
];
const SAMPLING_KEYS = ['temperature', 'top_p', 'top_k'];
const SETTLE_MS = 50;
const NO_RECORD_TIMEOUT_MS = 200;

type Json = Record<string, unknown>;

let anthropicRequests: Json[];
let usageRecords: Json[];
let messageReply: Json;
let modelListReply: () => Response;
let samplingAccepted: boolean;

function anthropicError(status: number, type: string, message: string) {
  return Response.json(
    { ...errorReply.body, error: { type, message } },
    { status }
  );
}

function answerMessage(body: Json): Response {
  anthropicRequests.push(body);

  if (!SERVED_MODELS.includes(body.model as string)) {
    return anthropicError(404, 'not_found_error', `model: ${body.model}`);
  }
  const samplingKey = SAMPLING_KEYS.find(key => key in body);
  if (samplingKey && !samplingAccepted) {
    return anthropicError(
      400,
      'invalid_request_error',
      `${samplingKey}: not supported`
    );
  }
  if (body.stream) {
    return new Response(streamedReply.body, {
      headers: { 'content-type': 'text/event-stream' },
    });
  }
  return Response.json(messageReply);
}

async function fakeFetch(
  input: string | URL | Request,
  init?: RequestInit
): Promise<Response> {
  const url = new URL(input instanceof Request ? input.url : input);
  const readBody = () => JSON.parse(init?.body as string) as Json;

  if (url.host === 'api.anthropic.com' && url.pathname === '/v1/messages') {
    return answerMessage(readBody());
  }
  if (url.host === 'api.anthropic.com' && url.pathname === '/v1/models') {
    return modelListReply();
  }
  if (
    url.host === 'api.revenium.ai' &&
    url.pathname.endsWith('/ai/completions')
  ) {
    usageRecords.push(readBody());
    return Response.json({ id: 'metered' });
  }
  throw new Error(`Unexpected request to ${url}`);
}

function modelList(models: Json[]) {
  return () => Response.json({ data: models, has_more: false });
}

function defaultModelIds() {
  return new ReveniumAnthropicChatModel().description.properties
    .filter(property => property.name === 'modelId')
    .map(property => ({
      mode: property.displayOptions?.show?.model?.[0] as string,
      modelId: property.default as string,
    }));
}

async function supplyChatModel(parameters: Json = {}): Promise<ChatAnthropic> {
  const values: Json = {
    model: 'fromList',
    modelId: CURRENT_MODEL,
    options: {},
    usageMetadata: {},
    ...parameters,
  };
  const context = createMockSupplyDataFunctions();
  context.getNodeParameter.mockImplementation((name: string) => values[name]);

  const { response } = await new ReveniumAnthropicChatModel().supplyData.call(
    context as unknown as ISupplyDataFunctions,
    0
  );
  return response as ChatAnthropic;
}

async function loadModelOptions(
  getCredentials = async (): Promise<unknown> => mockReveniumCredentials
) {
  return new ReveniumAnthropicChatModel().methods.loadOptions.getModels.call({
    getCredentials,
  } as unknown as ILoadOptionsFunctions);
}

async function runAgent(connections: { memory?: unknown; tools?: unknown[] }) {
  const values: Json = {
    promptSource: 'manual',
    prompt: 'What is the weather in San Francisco?',
    systemMessage: 'You are a helpful AI assistant.',
    requireFormat: false,
    memoryOptions: {},
    toolOptions: {},
  };
  const connected: Json = {
    ai_languageModel: await supplyChatModel(),
    ai_memory: connections.memory,
    ai_tool: connections.tools ?? [],
  };
  const context = {
    ...createMockExecuteFunctions(),
    continueOnFail: () => false,
  };
  context.getNodeParameter.mockImplementation((name: string) => values[name]);
  context.getInputConnectionData.mockImplementation(
    async (type: string) => connected[type]
  );

  const [items] = await new ReveniumAnthropicAIAgent().execute.call(
    context as unknown as IExecuteFunctions
  );
  return items![0]!.json;
}

async function onlyUsageRecord(): Promise<Json> {
  await vi.waitFor(() => expect(usageRecords.length).toBeGreaterThan(0));
  await new Promise(resolve => setTimeout(resolve, SETTLE_MS));
  expect(usageRecords).toHaveLength(1);
  return usageRecords[0]!;
}

async function streamText(): Promise<string> {
  const model = await supplyChatModel();
  let text = '';
  for await (const chunk of await model.stream('Hello')) {
    text += chunk.text;
  }
  return text;
}

function conversationMemory() {
  const earlier: BaseMessage[] = [
    new HumanMessage('My name is Ada.'),
    new AIMessage('Nice to meet you, Ada.'),
  ];
  return {
    loadMemoryVariables: vi.fn(async () => ({ chat_history: earlier })),
    saveContext: vi.fn(async () => undefined),
  };
}

beforeEach(() => {
  anthropicRequests = [];
  usageRecords = [];
  messageReply = plainReply.body;
  modelListReply = modelList([]);
  samplingAccepted = false;
  vi.stubGlobal('fetch', fakeFetch);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('chat model node', () => {
  it.each(defaultModelIds())(
    'a new chat node answers on its default model ($mode)',
    async ({ mode, modelId }) => {
      messageReply = thinkingReply.body;
      const model = await supplyChatModel({ model: mode, modelId });

      const reply = await model.invoke('Hello');

      expect(reply.text).toBe("Here's the answer to your question...");
      expect(anthropicRequests).toHaveLength(1);
      expect(anthropicRequests[0]!.model).toBe('claude-sonnet-5-6');
      await onlyUsageRecord();
    }
  );

  it.each(FALLBACK_MODELS)(
    'sends no sampling values the customer did not set ($name)',
    async ({ value }) => {
      const model = await supplyChatModel({ modelId: value });

      const reply = await model.invoke('Hello');

      expect(reply.text).toBe('Hello!');
      expect(anthropicRequests).toHaveLength(1);
      expect(SAMPLING_KEYS.filter(key => key in anthropicRequests[0]!)).toEqual(
        []
      );
    }
  );

  it('sends the sampling values the customer set, zero included', async () => {
    samplingAccepted = true;
    const model = await supplyChatModel({
      modelId: 'claude-haiku-5-5',
      options: { temperature: 0, topP: 0.9 },
    });

    await model.invoke('Hello');

    expect(anthropicRequests[0]).toMatchObject({ temperature: 0, top_p: 0.9 });
  });

  it('plain call', async () => {
    const model = await supplyChatModel({
      usageMetadata: {
        traceId: 'trace-42',
        subscriberId: 'sub-7',
        subscriberEmail: 'ada@example.com',
        organizationName: 'Example Org',
        productName: 'Example Product',
      },
    });

    const reply = await model.invoke('Hello');

    expect(reply.text).toBe('Hello!');
    expect(anthropicRequests).toHaveLength(1);
    expect(anthropicRequests[0]).toMatchObject({
      model: CURRENT_MODEL,
      messages: [{ role: 'user', content: 'Hello' }],
    });
    expect(await onlyUsageRecord()).toMatchObject({
      provider: 'ANTHROPIC',
      model: CURRENT_MODEL,
      transactionId: 'msg_01XFDUDYJgAACzvnptvVoYEL',
      stopReason: 'END',
      isStreamed: false,
      inputTokenCount: 2048,
      outputTokenCount: 503,
      cacheCreationTokenCount: 248,
      cacheReadTokenCount: 1800,
      traceId: 'trace-42',
      subscriber: { id: 'sub-7', email: 'ada@example.com' },
      organizationName: 'Example Org',
      productName: 'Example Product',
    });
  });

  it('reply cut off by the token limit', async () => {
    messageReply = tokenLimitReply.body;
    const model = await supplyChatModel();

    await model.invoke('Hello');

    expect((await onlyUsageRecord()).stopReason).toBe('TOKEN_LIMIT');
  });

  it('streamed call', async () => {
    expect(await streamText()).toBe('Hello!');
    expect(anthropicRequests).toHaveLength(1);
    expect(anthropicRequests[0]!.stream).toBe(true);
  });

  it.fails('a streamed call sends a usage record', async () => {
    await streamText();

    await vi.waitFor(() => expect(usageRecords).toHaveLength(1), {
      timeout: NO_RECORD_TIMEOUT_MS,
    });
  });
});

describe('chat model list', () => {
  it('lists every Claude model Anthropic returns, newest first', async () => {
    const { id: _id, ...modelWithoutId } = listedModel.body;
    modelListReply = modelList([
      {
        ...listedModel.body,
        id: 'claude-haiku-5-5',
        display_name: 'Claude Haiku 5.5',
        created_at: '2026-10-01T00:00:00Z',
      },
      {
        ...listedModel.body,
        id: 'claude-sonnet-5-6',
        display_name: 'Claude Sonnet 5.6',
        created_at: '2026-12-03T00:00:00Z',
      },
      {
        ...listedModel.body,
        id: 'another-family-1',
        display_name: 'Another Family 1',
        created_at: '2026-12-04T00:00:00Z',
      },
      modelWithoutId,
      {
        ...listedModel.body,
        id: 'claude-fable-5-2',
        display_name: 'Claude Fable 5.2',
        created_at: '2026-11-02T00:00:00Z',
      },
    ]);

    expect(await loadModelOptions()).toEqual([
      { name: 'Claude Sonnet 5.6', value: 'claude-sonnet-5-6' },
      { name: 'Claude Fable 5.2', value: 'claude-fable-5-2' },
      { name: 'Claude Haiku 5.5', value: 'claude-haiku-5-5' },
    ]);
  });

  it('shows the model id when Anthropic sends no display name', async () => {
    const { display_name: _displayName, ...unnamedModel } = listedModel.body;
    modelListReply = modelList([{ ...unnamedModel, id: 'claude-fable-5-2' }]);

    expect(await loadModelOptions()).toEqual([
      { name: 'claude-fable-5-2', value: 'claude-fable-5-2' },
    ]);
  });

  it.each([
    {
      reason: 'the list cannot be read',
      reply: () =>
        anthropicError(401, 'authentication_error', 'invalid x-api-key'),
      getCredentials: undefined,
    },
    {
      reason: 'the list is empty',
      reply: modelList([]),
      getCredentials: undefined,
    },
    {
      reason: 'the credentials are missing',
      reply: modelList([listedModel.body]),
      getCredentials: async () => {
        throw new Error('Node does not have any credentials set');
      },
    },
  ])(
    'offers the shared fallback list when $reason',
    async ({ reply, getCredentials }) => {
      modelListReply = reply;

      const options = await loadModelOptions(getCredentials);

      expect(options).toEqual(FALLBACK_MODELS);
      expect(options.map(option => option.value)).toEqual([
        'claude-opus-5-6',
        'claude-sonnet-5-6',
        'claude-fable-5-2',
        'claude-haiku-5-5',
      ]);
    }
  );
});

describe('agent node', () => {
  it('agent call with a tool', async () => {
    messageReply = toolUseReply.body;
    const schema = {
      type: 'object' as const,
      properties: {
        location: { type: 'string', description: 'City and state' },
        unit: { type: 'string', enum: ['celsius', 'fahrenheit'] },
      },
      required: ['location'],
    };
    const getWeather = vi.fn(async (_input: unknown) => '15 degrees');
    const tool = new DynamicStructuredTool({
      name: 'get_weather',
      description: 'Get the current weather in a given location',
      schema,
      func: getWeather,
    });

    const output = await runAgent({ tools: [tool] });

    expect(anthropicRequests).toHaveLength(1);
    expect(anthropicRequests[0]).toMatchObject({
      tools: [{ name: 'get_weather', input_schema: schema }],
      tool_choice: { type: 'auto' },
    });
    expect(getWeather).toHaveBeenCalledTimes(1);
    expect(getWeather.mock.calls[0]![0]).toEqual({
      location: 'San Francisco, CA',
      unit: 'celsius',
    });
    expect(output.tools_executed).toBe(1);
    await onlyUsageRecord();
  });

  it('agent call with memory', async () => {
    const output = await runAgent({ memory: conversationMemory() });

    expect(output.response).toBe('Hello!');
    expect(anthropicRequests).toHaveLength(1);
    expect(JSON.stringify(anthropicRequests[0]!.messages)).toContain(
      'What is the weather in San Francisco?'
    );
    await onlyUsageRecord();
  });

  it.fails('earlier messages from memory reach Anthropic', async () => {
    await runAgent({ memory: conversationMemory() });

    expect(JSON.stringify(anthropicRequests[0]!.messages)).toContain(
      'My name is Ada.'
    );
  });

  it('the agent returns text for a text-only reply', async () => {
    const output = await runAgent({});

    expect(output.response).toBe('Hello!');
  });

  it.fails('the agent returns text when the model thinks', async () => {
    messageReply = thinkingReply.body;

    const output = await runAgent({});

    expect(output.response).toBe("Here's the answer to your question...");
  });
});
