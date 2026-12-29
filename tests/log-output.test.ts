import { format } from 'node:util';

import { HumanMessage } from '@langchain/core/messages';
import type { IExecuteFunctions, ISupplyDataFunctions } from 'n8n-workflow';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { getErrorSummary } from '../src/utils/error-handling/index.js';
import {
  createMockExecuteFunctions,
  createMockSupplyDataFunctions,
  mockReveniumCredentials,
} from './integration/setup.js';
import { fakeKey, hidingFailure, leakedKeyParts, refusalOf, UNRECORDED_USAGE_WARNING } from './fixtures/leaked-key-parts.js';

const MESSAGE = 'marker-user-message';
const REPLY = 'marker-model-reply';
const HISTORY = 'marker-history-text';
const TOOL_ARG = 'marker-tool-argument';
const TOOL_RESULT = 'marker-tool-result';
const TOOL_DESCRIPTION = 'marker-tool-description';
const MALFORMED_ARG = 'marker-malformed-argument';
const STORE_DETAIL = 'marker-store-detail';
const EMAIL = 'marker-subscriber@example.com';
const CREDENTIAL_VALUE = 'marker-credential-value';
const STATUS_TEXT = 'marker-status-text';
const REPLY_ID = 'marker-reply-id';
const CONTENT_TYPE = 'text/marker-content-type';
const REPLY_DETAIL = 'marker-reply-detail';
const CONTENT = [
  MESSAGE, REPLY, HISTORY, TOOL_ARG, TOOL_RESULT, TOOL_DESCRIPTION,
  MALFORMED_ARG, STORE_DETAIL, EMAIL, CREDENTIAL_VALUE,
  STATUS_TEXT, REPLY_ID, CONTENT_TYPE, REPLY_DETAIL,
];

const REPLY_HEADERS = { 'content-type': CONTENT_TYPE, 'content-length': `2000000 ${REPLY_DETAIL}` };

const CONSOLE_METHODS = ['log', 'debug', 'info', 'warn', 'error', 'trace', 'dir'] as const;
const LINE_PREFIX = /^\S+ \[\w+\] revenium_middleware\.extension: /;
const usageMetadata = {
  subscriberId: 'subscriber-1',
  subscriberEmail: EMAIL,
  subscriberCredentialName: 'credential-name',
  subscriberCredential: CREDENTIAL_VALUE,
};

let lines: string[];
let fetchMock: ReturnType<typeof vi.fn>;

const contentInLog = () => CONTENT.filter((marker) => lines.join('\n').includes(marker));

const jsonResponse = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

function providerBody(): unknown {
  return {
    id: 'msg-1', type: 'message', role: 'assistant', model: 'claude-sonnet-4-20250514',
    content: [{ type: 'text', text: REPLY }], stop_reason: 'end_turn', stop_sequence: null,
    usage: { input_tokens: 3, output_tokens: 4 },
  };
}

async function loadNodes(logLevel: string | undefined) {
  vi.stubEnv('REVENIUM_LOG_LEVEL', logLevel);
  vi.resetModules();
  const { ReveniumAnthropicAIAgent } = await import('../nodes/ReveniumAIAgent/ReveniumAIAgent.node.js');
  const { ReveniumAnthropicChatModel } = await import(
    '../nodes/ReveniumAnthropicChatModel/ReveniumAnthropicChatModel.node.js'
  );
  return { agent: new ReveniumAnthropicAIAgent(), chatModelNode: new ReveniumAnthropicChatModel() };
}

function agentContext(
  connections: { model: unknown; memory?: unknown; tools?: unknown[] },
  continueOnFail = false
) {
  const parameters: Record<string, unknown> = {
    promptSource: 'chatTrigger', systemMessage: 'You are helpful.', requireFormat: false,
    memoryOptions: {}, toolOptions: {},
  };
  const byType: Record<string, unknown> = {
    ai_languageModel: [connections.model],
    ai_memory: connections.memory ? [connections.memory] : undefined,
    ai_tool: connections.tools,
  };
  const context = createMockExecuteFunctions();
  context.getInputData.mockReturnValue([{ json: { chatInput: MESSAGE } }]);
  context.getNodeParameter.mockImplementation((name: string) => parameters[name]);
  context.getInputConnectionData.mockImplementation((type: string) => byType[type]);
  return Object.assign(context, { continueOnFail: () => continueOnFail }) as unknown as IExecuteFunctions;
}

function supplyContext(modelId: string, credentialFields: Record<string, string> = {}) {
  const parameters: Record<string, unknown> = { model: 'byId', modelId, options: {}, usageMetadata };
  const context = createMockSupplyDataFunctions();
  context.getCredentials.mockResolvedValue({ ...mockReveniumCredentials, usageMetadata, ...credentialFields });
  context.getNodeParameter.mockImplementation((name: string) => parameters[name]);
  return context as unknown as ISupplyDataFunctions;
}

function conversation() {
  const toolCalls = [
    { id: 'call-1', name: 'lookup', args: { query: TOOL_ARG } },
    { id: 'call-2', name: '', args: { city: MALFORMED_ARG } },
    { id: 'call-3', name: 'lookup', args: MALFORMED_ARG },
  ];
  const model = { invoke: vi.fn(async () => ({ content: REPLY, tool_calls: toolCalls })) };
  const tool = {
    name: 'lookup',
    description: { schema: { type: 'object', properties: { query: { type: 'string', description: TOOL_DESCRIPTION } } } },
    call: vi.fn(async () => TOOL_RESULT),
  };
  const memory = {
    loadMemoryVariables: vi.fn(async () => ({ pastTurns: [{ type: 'human', content: HISTORY }] })),
    saveContext: vi.fn(async () => undefined),
  };
  return { model, tool, memory, toolCalls };
}

beforeEach(() => {
  vi.stubEnv('NODE_ENV', 'test');
  lines = [];
  for (const method of CONSOLE_METHODS) {
    vi.spyOn(console, method).mockImplementation((...args: unknown[]) => {
      lines.push(format(...args).replace(LINE_PREFIX, ''));
    });
  }
  fetchMock = vi.fn(async (input: unknown, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    return jsonResponse(url.includes('revenium') ? { id: REPLY_ID, request: init?.body } : providerBody());
  });
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

vi.setConfig({ testTimeout: 30_000 });

describe.each([['default', undefined], ['DEBUG', 'DEBUG']])('agent log output at %s level', (_label, level) => {
  it('logs sizes and field names and leaves the run unchanged', async () => {
    const { agent } = await loadNodes(level);
    const { model, tool, memory, toolCalls } = conversation();

    const [[item]] = await agent.execute.call(agentContext({ model, memory, tools: [tool] }));

    expect(contentInLog()).toEqual([]);
    expect(lines).toContain('Processing user message: length=19');
    expect(lines).toContain("Invalid tool call structure: name=, argument fields=[ 'city' ]");
    expect(lines).toContain("Invalid tool call structure: name=lookup, argument fields='string'");
    if (level === 'DEBUG') {
      expect(lines).toContain("Checking all memory variable fields: [ 'pastTurns' ]");
      expect(lines).toContain("Executing tool: lookup with argument fields: [ 'query' ]");
      expect(lines).toContain('Tool lookup result: type=string, length=18');
    }

    expect(item!.json).toMatchObject({ response: REPLY, tool_calls: toolCalls, conversation_saved: true, tools_executed: 3 });
    const sent = (model.invoke.mock.calls[0] as unknown as [Array<{ content: string }>])[0];
    expect(sent.map((message) => message.content)).toEqual([expect.stringContaining('You are helpful.'), HISTORY, MESSAGE]);
    expect(tool.call.mock.calls).toEqual([[{ query: TOOL_ARG }]]);
    expect(memory.saveContext.mock.calls).toEqual([
      [{ input: '[TOOL CALL] lookup' }, { output: expect.stringContaining(TOOL_RESULT) }],
      [{ input: MESSAGE }, { output: REPLY }],
    ]);
  });

  it('logs tool field names, and the error name when a tool schema fails', async () => {
    const { agent } = await loadNodes(level);
    const { model, tool } = conversation();
    const broken = {
      name: 'broken',
      get description(): never {
        throw new Error(TOOL_DESCRIPTION);
      },
    };

    await agent.execute.call(agentContext({ model, tools: [tool, broken] }));

    expect(contentInLog()).toEqual([]);
    expect(lines).toContain("Error processing tool broken: { name: 'Error' }");
    if (level === 'DEBUG') expect(lines).toContain("Added tool schema for lookup: fields=[ 'query' ]");
  });

  it('logs the error name when a history item fails', async () => {
    const { agent } = await loadNodes(level);
    const { model, memory } = conversation();
    const broken = {
      type: 'human',
      get content(): never {
        throw new Error(HISTORY);
      },
    };
    memory.loadMemoryVariables.mockResolvedValue({ pastTurns: [broken] });

    await agent.execute.call(agentContext({ model, memory }));

    expect(contentInLog()).toEqual([]);
    expect(lines).toContain("Error processing history message: { name: 'Error' }");
  });

  it('logs the error name when memory cannot be read', async () => {
    const { agent } = await loadNodes(level);
    const { model, memory } = conversation();
    memory.loadMemoryVariables.mockRejectedValue(
      Object.assign(new Error('memory store unavailable'), { parameters: [STORE_DETAIL] })
    );

    await agent.execute.call(agentContext({ model, memory }));

    expect(contentInLog()).toEqual([]);
    expect(lines).toContain("Error loading memory: { name: 'Error' }");
  });

  it('logs name and status when the provider call fails, and throws the full message', async () => {
    const { agent } = await loadNodes(level);
    const model = {
      invoke: vi.fn().mockRejectedValue(Object.assign(new Error(`rejected: ${MESSAGE}`), { status: 400 })),
    };

    await expect(agent.execute.call(agentContext({ model }))).rejects.toThrow(MESSAGE);

    expect(contentInLog()).toEqual([]);
    expect(lines).toContain("Error calling chat model: { name: 'Error', status: 400 }");
    expect(lines).toContain("AI Agent execution error: { name: 'NodeOperationError' }");
  });

  it('keeps the full message on the continue-on-fail item', async () => {
    const { agent } = await loadNodes(level);
    const model = { invoke: vi.fn().mockRejectedValue(new Error(`rejected: ${MESSAGE}`)) };

    const [[item]] = await agent.execute.call(agentContext({ model }, true));

    expect(contentInLog()).toEqual([]);
    expect(item!.json.error).toContain(MESSAGE);
  });

  it('logs the error name when a tool fails', async () => {
    const { agent } = await loadNodes(level);
    const { model, tool } = conversation();
    tool.call.mockRejectedValue(new Error(`lookup failed for ${TOOL_ARG}`));

    await agent.execute.call(agentContext({ model, tools: [tool] }));

    expect(contentInLog()).toEqual([]);
    expect(lines).toContain("Error executing tool lookup: { name: 'Error' }");
  });

  it('logs a tool call without arguments as null', async () => {
    const { agent } = await loadNodes(level);
    const model = {
      invoke: vi.fn(async () => ({ content: REPLY, tool_calls: [{ id: 'call-1', name: 'lookup', args: null }] })),
    };

    await agent.execute.call(agentContext({ model }));

    expect(contentInLog()).toEqual([]);
    expect(lines).toContain("Invalid tool call structure: name=lookup, argument fields='null'");
  });

  it('logs a code when a tool times out', async () => {
    vi.stubEnv('REVENIUM_TOOL_TIMEOUT', '5');
    const { agent } = await loadNodes(level);
    const { model, tool } = conversation();
    tool.call.mockReturnValue(new Promise<never>(() => undefined));

    await agent.execute.call(agentContext({ model, tools: [tool] }));

    expect(contentInLog()).toEqual([]);
    expect(lines).toContain("Error executing tool lookup: { name: 'ReveniumError', code: 'TOOL_TIMEOUT' }");
  });

  it('logs a code when a tool cannot be called', async () => {
    const { agent } = await loadNodes(level);
    const { model } = conversation();

    await agent.execute.call(agentContext({ model, tools: [{ name: 'lookup' }] }));

    expect(contentInLog()).toEqual([]);
    expect(lines).toContain("Error executing tool lookup: { name: 'ReveniumError', code: 'TOOL_NOT_CALLABLE' }");
  });

  it('logs the error name when memory cannot be saved', async () => {
    const { agent } = await loadNodes(level);
    const { model, tool, memory } = conversation();
    memory.saveContext.mockRejectedValue(new Error(`could not save ${MESSAGE}`));

    await agent.execute.call(agentContext({ model, memory, tools: [tool] }));

    expect(contentInLog()).toEqual([]);
    expect(lines).toContain("Error saving tool call to memory: { name: 'Error' }");
    expect(lines).toContain("Error saving to memory: { name: 'Error' }");
  });

  it('logs name and status when a streaming call fails, and throws the full message', async () => {
    const { chatModelNode } = await loadNodes(level);
    const { response: model } = await chatModelNode.supplyData.call(supplyContext('claude-sonnet-4-20250514'), 0);
    fetchMock.mockImplementation(async () =>
      jsonResponse({ error: { type: 'invalid_request_error', message: `rejected: ${MESSAGE}` } }, 400)
    );
    const streaming = model as {
      _streamResponseChunks(messages: HumanMessage[], options: object): AsyncGenerator<unknown>;
    };

    await expect(streaming._streamResponseChunks([new HumanMessage(MESSAGE)], {}).next()).rejects.toThrow(MESSAGE);

    expect(contentInLog()).toEqual([]);
    expect(lines).toContainEqual(
      expect.stringMatching(/^Revenium Chat Model - streaming error: \{ name: '\w+', status: 400 \}$/)
    );
  });

  it('logs subscriber field names only and meters the call in full', async () => {
    const { agent, chatModelNode } = await loadNodes(level);
    const { response: model } = await chatModelNode.supplyData.call(supplyContext('claude-sonnet-4-20250514'), 0);

    await agent.execute.call(agentContext({ model }));
    await vi.waitFor(() => expect(lines.join('\n')).toContain('Revenium tracking successful'));

    expect(contentInLog()).toEqual([]);
    if (level === 'DEBUG') expect(lines).toContain("Built subscriber object with fields: [ 'id', 'email', 'credential' ]");
    const metering = fetchMock.mock.calls.find(([input]) => String(input).includes('revenium'))!;
    expect(JSON.parse(metering[1].body)).toMatchObject({
      totalTokenCount: 7,
      subscriber: { email: EMAIL, credential: { name: 'credential-name', value: CREDENTIAL_VALUE } },
    });
  });
});

describe.each([
  ['default', undefined, undefined],
  ['DEBUG', 'DEBUG', undefined],
  ['DEBUG in development', 'DEBUG', 'development'],
])('refused request log output at %s level', (_label, level, environment) => {
  const credentials = {
    apiKey: mockReveniumCredentials.reveniumApiKey, baseUrl: mockReveniumCredentials.reveniumBaseUrl,
  };

  beforeEach(() => {
    if (environment) vi.stubEnv('NODE_ENV', environment);
    fetchMock.mockImplementation(async (input: unknown, init?: RequestInit) => {
      const url = String(input instanceof Request ? input.url : input);
      if (!url.includes('revenium')) return jsonResponse(providerBody(url));
      return new Response(`rejected: ${String(init?.body)} ${MESSAGE} ${EMAIL} ${CREDENTIAL_VALUE} ${REPLY_ID}`, {
        status: 400, statusText: STATUS_TEXT, headers: REPLY_HEADERS,
      });
    });
  });

  it('logs only the status of refused usage and returns the reply', async () => {
    const { agent, chatModelNode } = await loadNodes(level);
    const { response: model } = await chatModelNode.supplyData.call(supplyContext('claude-sonnet-4-20250514'), 0);

    const [[item]] = await agent.execute.call(agentContext({ model }));
    await vi.waitFor(() => expect(lines.join('\n')).toContain('Revenium tracking failed'));

    expect(contentInLog()).toEqual([]);
    expect(lines).toContain('Revenium API error: status=400');
    expect(lines).toContain('Revenium tracking failed: Revenium API error: 400');
    expect(item!.json.response).toBe(REPLY);
  });

  it('logs only the status of a refused tool event', async () => {
    vi.stubEnv('REVENIUM_METERING_API_KEY', credentials.apiKey);
    await loadNodes(level);
    const { reportToolCall } = await import('../src/tool-tracker.js');

    reportToolCall('lookup', {
      transactionId: 'tool-tx', durationMs: 5, success: false, errorMessage: MESSAGE, usageMetadata,
    });
    await vi.waitFor(() => expect(lines.join('\n')).toContain('Failed to send tool event'));

    expect(contentInLog()).toEqual([]);
    expect(lines).toContain(
      'Tool event API error: status=400, transactionId=tool-tx, toolId=lookup'
    );
  });

  it('keeps the reply body out of the thrown request error', async () => {
    await loadNodes(level);
    const { createCompletion } = await import('../src/utils/index.js');

    await expect(createCompletion({ transactionId: 'response-1' } as never, credentials)).rejects.toHaveProperty(
      'message', 'Revenium API error: 400'
    );

    expect(contentInLog()).toEqual([]);
  });

  it('keeps the reply body out of the usage service error', async () => {
    await loadNodes(level);
    const { ReveniumService } = await import('../src/services/revenium/index.js');
    const service = new ReveniumService(credentials) as unknown as {
      sendTrackingData(payload: object): Promise<unknown>;
    };

    await expect(service.sendTrackingData({})).rejects.toHaveProperty(
      'message', 'Revenium API error: 400'
    );

    expect(contentInLog()).toEqual([]);
  });
});

describe('memory load error details at DEBUG level', () => {
  const detailLines = () => lines.filter((line) => line.startsWith('Full memory load error details: '));

  async function runWithUnavailableMemory() {
    const { agent } = await loadNodes('DEBUG');
    const { model, memory } = conversation();
    memory.loadMemoryVariables.mockRejectedValue(new Error('memory store unavailable'));

    await agent.execute.call(agentContext({ model, memory }));

    expect(lines).toContain("Error loading memory: { name: 'Error' }");
  }

  it('are not logged outside development', async () => {
    await runWithUnavailableMemory();

    expect(detailLines()).toEqual([]);
  });

  it('are logged in development', async () => {
    vi.stubEnv('NODE_ENV', 'development');

    await runWithUnavailableMemory();

    expect(detailLines()).toEqual([
      expect.stringMatching(/^Full memory load error details: \{\s+message: 'memory store unavailable',\s+name: 'Error',/),
    ]);
  });
});

const meteringConfig = {
  apiKey: mockReveniumCredentials.reveniumApiKey, baseUrl: mockReveniumCredentials.reveniumBaseUrl,
};

const closedConnectionBody = () =>
  new ReadableStream({ start: (controller) => controller.error(new Error('connection closed')) });

function answerMetering(body: () => BodyInit, status: number) {
  fetchMock.mockImplementation(async (input: unknown) => {
    const url = String(input instanceof Request ? input.url : input);
    if (!url.includes('revenium')) return jsonResponse(providerBody());
    return new Response(body(), { status, statusText: STATUS_TEXT, headers: REPLY_HEADERS });
  });
}

async function sendUsageRecord(): Promise<unknown> {
  const { ReveniumService } = await import('../src/services/revenium/index.js');
  const service = new ReveniumService(meteringConfig) as unknown as {
    sendTrackingData(payload: object): Promise<unknown>;
  };
  return service.sendTrackingData({ transactionId: 'response-1' });
}

async function meteringBodiesUsed(): Promise<boolean[]> {
  const replies: Response[] = await Promise.all(fetchMock.mock.results.map(({ value }) => value));
  return replies
    .filter((_reply, index) => String(fetchMock.mock.calls[index]![0]).includes('revenium'))
    .map((reply) => reply.bodyUsed);
}

describe.each([
  ['complete', () => MESSAGE],
  ['interrupted', closedConnectionBody],
])('Revenium reply with %s body', (_label, body) => {
  it('is read when a chat model record is refused', async () => {
    answerMetering(body, 400);
    const { agent, chatModelNode } = await loadNodes('DEBUG');
    const { response: model } = await chatModelNode.supplyData.call(supplyContext('claude-sonnet-4-20250514'), 0);

    await agent.execute.call(agentContext({ model }));
    await vi.waitFor(() => expect(lines.join('\n')).toContain('Revenium tracking failed'));

    expect(contentInLog()).toEqual([]);
    expect(lines).toContain('Revenium tracking failed: Revenium API error: 400');
    expect(await meteringBodiesUsed()).toEqual([true]);
  });

  it('is read when a chat model record is accepted', async () => {
    answerMetering(body, 201);
    const { agent, chatModelNode } = await loadNodes('DEBUG');
    const { response: model } = await chatModelNode.supplyData.call(supplyContext('claude-sonnet-4-20250514'), 0);

    await agent.execute.call(agentContext({ model }));
    await vi.waitFor(() => expect(lines.join('\n')).toMatch(/Revenium tracking (successful|failed)/));

    expect(contentInLog()).toEqual([]);
    expect(lines).toContainEqual(expect.stringMatching(/^Revenium tracking successful: requestId=\S+, tokens=7$/));
    expect(await meteringBodiesUsed()).toEqual([true]);
  });

  it('is read when a tool event is refused', async () => {
    answerMetering(body, 400);
    vi.stubEnv('REVENIUM_METERING_API_KEY', meteringConfig.apiKey);
    await loadNodes('DEBUG');
    const { reportToolCall } = await import('../src/tool-tracker.js');

    reportToolCall('lookup', { transactionId: 'tool-tx', durationMs: 5, success: true });
    await vi.waitFor(() => expect(lines.join('\n')).toContain('Failed to send tool event'));

    expect(contentInLog()).toEqual([]);
    expect(lines).toContain(
      'Failed to send tool event: transactionId=tool-tx, toolId=lookup, error=Revenium tool event API error: 400'
    );
    expect(await meteringBodiesUsed()).toEqual([true]);
  });

  it('is read when a completion request is refused', async () => {
    answerMetering(body, 400);
    await loadNodes('DEBUG');
    const { createCompletion } = await import('../src/utils/index.js');

    await expect(createCompletion({ transactionId: 'response-1' } as never, meteringConfig)).rejects.toHaveProperty(
      'message', 'Revenium API error: 400'
    );

    expect(contentInLog()).toEqual([]);
    expect(await meteringBodiesUsed()).toEqual([true]);
  });

  it('is read when the usage service is refused', async () => {
    answerMetering(body, 400);
    await loadNodes('DEBUG');

    await expect(sendUsageRecord()).rejects.toHaveProperty('message', 'Revenium API error: 400');

    expect(contentInLog()).toEqual([]);
    expect(await meteringBodiesUsed()).toEqual([true]);
  });
});

describe.each([['default', undefined], ['DEBUG', 'DEBUG']])('accepted request log output at %s level', (_label, level) => {
  beforeEach(() => answerMetering(() => JSON.stringify({ id: REPLY_ID }), 201));

  it('logs the request id of accepted usage', async () => {
    const { agent, chatModelNode } = await loadNodes(level);
    const { response: model } = await chatModelNode.supplyData.call(supplyContext('claude-sonnet-4-20250514'), 0);

    await agent.execute.call(agentContext({ model }));
    await vi.waitFor(() => expect(lines.join('\n')).toMatch(/Revenium tracking (successful|failed)/));

    expect(contentInLog()).toEqual([]);
    expect(lines).toContainEqual(expect.stringMatching(/^Revenium tracking successful: requestId=\S+, tokens=7$/));
  });

  it('logs the status number of an accepted tool event', async () => {
    vi.stubEnv('REVENIUM_METERING_API_KEY', meteringConfig.apiKey);
    await loadNodes(level);
    const { reportToolCall } = await import('../src/tool-tracker.js');

    reportToolCall('lookup', { transactionId: 'tool-tx', durationMs: 5, success: true });
    await vi.waitFor(async () => expect(await meteringBodiesUsed()).toHaveLength(1));
    await new Promise((resolve) => setImmediate(resolve));

    expect(contentInLog()).toEqual([]);
    if (level === 'DEBUG') {
      expect(lines).toContain('Tool event response: status=201, transactionId=tool-tx, toolId=lookup');
      expect(lines).toContain('Tool event dispatched successfully: transactionId=tool-tx, toolId=lookup');
    }
  });

  it('logs no reply details for an accepted completion request', async () => {
    await loadNodes(level);
    const { createCompletion } = await import('../src/utils/index.js');

    await expect(createCompletion({ transactionId: 'response-1' } as never, meteringConfig)).resolves.toEqual({ id: REPLY_ID });

    expect(contentInLog()).toEqual([]);
    if (level === 'DEBUG') expect(lines).toContain('Revenium completion response: transactionId=response-1');
  });

  it('logs the request id from the usage service', async () => {
    await loadNodes(level);

    await expect(sendUsageRecord()).resolves.toEqual({ id: REPLY_ID });

    expect(contentInLog()).toEqual([]);
    if (level === 'DEBUG') expect(lines).toContain('Revenium tracking successful: requestId=response-1');
  });
});

describe('accepted reply that is not JSON', () => {
  const PARSE_MESSAGE = 'Revenium API returned a reply that is not valid JSON';

  beforeEach(() => answerMetering(() => MESSAGE, 200));

  it('fails a completion request with a fixed message', async () => {
    await loadNodes('DEBUG');
    const { createCompletion } = await import('../src/utils/index.js');

    const error = await createCompletion({ transactionId: 'response-1' } as never, meteringConfig).catch(
      (reason: Error) => reason
    );

    expect(error).toMatchObject({ message: PARSE_MESSAGE });
    expect(format('%O', error)).not.toContain(MESSAGE);
    expect(contentInLog()).toEqual([]);
  });

  it('fails usage tracking with a fixed message', async () => {
    await loadNodes('DEBUG');

    const error = await sendUsageRecord().catch((reason: Error) => reason);

    expect(error).toMatchObject({ message: PARSE_MESSAGE });
    expect(format('%O', error)).not.toContain(MESSAGE);
    expect(contentInLog()).toEqual([]);
  });

  it('logs a fixed message when the usage summary cannot be read', async () => {
    vi.useFakeTimers();
    try {
      await loadNodes('DEBUG');
      const { printUsageSummary, setConfig } = await import('../src/utils/summary-printer.js');
      setConfig({
        reveniumApiKey: meteringConfig.apiKey, reveniumBaseUrl: meteringConfig.baseUrl, teamId: 'team-1', printSummary: 'json',
      });

      printUsageSummary({ transactionId: 'response-1', model: 'claude-sonnet-4-20250514', requestDuration: 10 } as never);
      await vi.runAllTimersAsync();
    } finally {
      vi.useRealTimers();
    }

    expect(contentInLog()).toEqual([]);
    const failures = lines.filter((line) => line.startsWith('Failed to fetch completion metrics'));
    expect(failures.map((line) => line.replace(/\s+/g, ' '))).toEqual(
      [1, 2, 3].map((attempt) => `Failed to fetch completion metrics { error: '${PARSE_MESSAGE}', attempt: ${attempt} }`)
    );
    expect(lines).toContainEqual(expect.stringContaining('"costStatus":"pending"'));
  });
});

it('keeps the connection error when an accepted reply is interrupted', async () => {
  answerMetering(closedConnectionBody, 200);
  await loadNodes('DEBUG');
  const { createCompletion } = await import('../src/utils/index.js');

  await expect(createCompletion({ transactionId: 'response-1' } as never, meteringConfig)).rejects.toHaveProperty(
    'message', 'connection closed'
  );
});

describe.each([
  ['default', undefined, undefined],
  ['DEBUG', 'DEBUG', undefined],
  ['DEBUG in development', 'DEBUG', 'development'],
])('Revenium key in the log at %s level', (_label, level, environment) => {
  const REFUSAL = refusalOf('Revenium API key');
  const MODEL = 'claude-sonnet-4-20250514';
  const MALFORMED = [
    ['a line feed', '\n'],
    ['a NUL', String.fromCharCode(0)],
  ];
  const baseUrl = mockReveniumCredentials.reveniumBaseUrl;

  const logged = (text: string) => lines.some((line) => line.includes(text));
  const leakedInLogOr = (error = '') => leakedKeyParts(`${lines.join('\n')}${error}`);
  const reveniumCalls = () => fetchMock.mock.calls.filter(([input]) => String(input).includes('revenium'));
  const reveniumCallCount = () => reveniumCalls().length;
  const sentKeys = () => reveniumCalls().map(([, init]) => init.headers['x-api-key']);
  const warnings = () => vi.mocked(console.warn).mock.calls.length;
  const settle = () => new Promise((resolve) => setImmediate(resolve));

  function expectUsageSkippedWithOneWarning() {
    expect(leakedInLogOr()).toEqual([]);
    expect(reveniumCallCount()).toBe(0);
    expect(warnings()).toBe(1);
    expect(logged(UNRECORDED_USAGE_WARNING)).toBe(true);
  }

  async function recordUsage(apiKey: string) {
    vi.useFakeTimers();
    try {
      await loadNodes(level);
      const { logTokenUsage } = await import('../src/utils/index.js');
      const now = new Date().toISOString();

      const call = hidingFailure(() =>
        logTokenUsage(
          'response-1', MODEL, 3, 4, 7, 0, 'END', now, now, 10, usageMetadata, false, 0,
          { apiKey, baseUrl }
        )
      );
      await vi.runAllTimersAsync();
      await call;
    } finally {
      vi.useRealTimers();
    }
  }

  async function sendToolEvent(apiKey: string) {
    vi.stubEnv('REVENIUM_METERING_API_KEY', apiKey);
    await loadNodes(level);
    const { reportToolCall } = await import('../src/tool-tracker.js');

    reportToolCall('lookup', { transactionId: 'tool-tx', durationMs: 5, success: true });
    await vi.waitFor(() => expect(reveniumCallCount()).toBe(1));
  }

  async function requestCompletion(apiKey: string) {
    await loadNodes(level);
    const { createCompletion } = await import('../src/utils/index.js');
    return createCompletion({ transactionId: 'response-1' } as never, { apiKey, baseUrl });
  }

  beforeEach(() => {
    if (environment) vi.stubEnv('NODE_ENV', environment);
    fetchMock.mockImplementation(async (input: unknown, init?: RequestInit) => {
      new Headers(init?.headers);
      const url = String(input instanceof Request ? input.url : input);
      return jsonResponse(url.includes('revenium') ? { id: REPLY_ID } : providerBody());
    });
  });

  it.each(MALFORMED)('answers with a chat model key with %s, sends no usage and warns once', async (_name, separator) => {
    const { agent, chatModelNode } = await loadNodes(level);
    const context = supplyContext(MODEL, { reveniumApiKey: fakeKey(separator!) });
    const { response: model } = await hidingFailure(() => chatModelNode.supplyData.call(context, 0));

    const [[item]] = await hidingFailure(() => agent.execute.call(agentContext({ model })));
    await vi.waitFor(() => expect(warnings()).toBeGreaterThan(0));
    await settle();

    expect(item!.json.response).toBe(REPLY);
    expectUsageSkippedWithOneWarning();
  });

  it('runs a tool with a key with a line feed, sends no tool event and warns once', async () => {
    vi.stubEnv('REVENIUM_METERING_API_KEY', fakeKey('\n'));
    await loadNodes(level);
    const { meterTool } = await import('../src/tool-tracker.js');

    await expect(hidingFailure(() => meterTool('lookup', () => TOOL_RESULT))).resolves.toBe(TOOL_RESULT);
    await vi.waitFor(() => expect(warnings()).toBeGreaterThan(0));
    await settle();

    expectUsageSkippedWithOneWarning();
  });

  it.each(MALFORMED)('skips a usage record whose key holds %s and warns once', async (_name, separator) => {
    await recordUsage(fakeKey(separator!));

    expectUsageSkippedWithOneWarning();
  });

  it.each(MALFORMED)('skips a completion request whose key holds %s and warns once', async (_name, separator) => {
    let failure = '';
    let reply: unknown = 'no reply';

    try {
      reply = await requestCompletion(fakeKey(separator!));
    } catch (error) {
      failure = format('%O', error);
    }

    expect(leakedInLogOr(failure)).toEqual([]);
    expect(failure === '').toBe(true);
    expect(reply).toBeNull();
    expectUsageSkippedWithOneWarning();
  });

  it('refuses to build headers from a key with a line feed without showing it', async () => {
    const { getSecureHeaders } = await import('../src/utils/index.js');
    let refusal = '';

    try {
      getSecureHeaders(fakeKey('\n'));
    } catch (error) {
      refusal = format('%O', error);
    }

    expect(leakedKeyParts(refusal)).toEqual([]);
    expect(refusal.includes(REFUSAL)).toBe(true);
  });

  it('skips a usage service record whose key holds a line feed and warns once', async () => {
    await loadNodes(level);
    const { ReveniumService } = await import('../src/services/revenium/index.js');
    const service = new ReveniumService({ apiKey: fakeKey('\n'), baseUrl, teamId: 'team-1', printSummary: 'json' });

    const reply = await hidingFailure(() =>
      service.trackUsage([], { generations: [] }, { usage: { input_tokens: 3, output_tokens: 4 } }, undefined, 10, MODEL)
    );
    expect(reply).toBeNull();
    await settle();

    expectUsageSkippedWithOneWarning();
  });

  it.each([
    ['usage record', recordUsage],
    ['completion request', requestCompletion],
    ['tool event', sendToolEvent],
  ])('sends the trimmed key with a %s', async (_name, send) => {
    await hidingFailure(() => send(`${fakeKey('-')}\u00a0`));

    expect(sentKeys().map((key) => key === fakeKey('-'))).toEqual([true]);
  });

  it('logs only that a chat model key is set', async () => {
    const { agent, chatModelNode } = await loadNodes(level);
    const context = supplyContext(MODEL, { reveniumApiKey: fakeKey('-') });
    const { response: model } = await hidingFailure(() => chatModelNode.supplyData.call(context, 0));

    await hidingFailure(() => agent.execute.call(agentContext({ model })));
    await vi.waitFor(() => expect(logged('Revenium tracking successful')).toBe(true));

    expect(leakedInLogOr()).toEqual([]);
    expect(logged('apiKey=set')).toBe(level === 'DEBUG');
  });

  it('logs only that a usage service key is set', async () => {
    await loadNodes(level);
    const { ReveniumService } = await import('../src/services/revenium/index.js');
    const service = new ReveniumService({ apiKey: fakeKey('-'), baseUrl }) as unknown as {
      sendTrackingData(payload: object): Promise<unknown>;
    };

    await hidingFailure(() => service.sendTrackingData({ transactionId: 'response-1' }));

    expect(leakedInLogOr()).toEqual([]);
    expect(logged('apiKey=set')).toBe(level === 'DEBUG');
  });
});

describe('getErrorSummary', () => {
  it.each([
    ['an error with a status code', Object.assign(new Error('text'), { code: 'FAILED', statusCode: 503 }),
      { name: 'Error', code: 'FAILED', status: 503 }],
    ['a provider error with a status', Object.assign(new TypeError('text'), { status: 429 }),
      { name: 'TypeError', status: 429 }],
    ['a thrown string', 'text', { name: 'string' }],
    ['a thrown null', null, { name: 'null' }],
  ])('summarizes %s', (_label, error, summary) => {
    expect(getErrorSummary(error)).toStrictEqual(summary);
  });
});
