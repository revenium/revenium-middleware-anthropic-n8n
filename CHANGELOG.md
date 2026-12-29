# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.0.2] - 2026-12-29

### Changed

- The Revenium Anthropic Chat Model node defaults to claude-sonnet-5-6 and lists the models Anthropic returns for the configured key.
- @anthropic-ai/sdk moves to ^1.3.0, @langchain/anthropic to ^1.6.0 and @langchain/core to ^1.3.2. Node.js 20 or later is required.
- Log lines carry sizes, field names, status numbers and request ids instead of message content or Revenium reply bodies.
- The Revenium Anthropic Chat Model node now refuses an Anthropic API key that holds a space, a line break or another character that is not visible ASCII inside it. A workflow with such a key stops with an error that does not show the key.
- A Revenium API key of that kind is never sent. The AI call and the tool still run, and one warning says that usage is not being recorded.
- Debug log lines say only whether a Revenium API key is set.

### Security

- Releases are published only from GitHub after a malware scan; the scan report is attached to each GitHub release.

## [1.0.1] - 2026-06-04

### Fixed

- Remove type:module from package.json conflicting with CommonJS TypeScript output
- Rename wire keys organizationId/productId to organizationName/productName
- Rename n8n UI displayNames from Organization ID/Product ID to Organization Name/Product Name

## [1.0.0] - 2026-03-19

### Added

- ReveniumAnthropicChatModel node for n8n
- ReveniumAIAgent node for n8n
- Automatic usage metering to Revenium
- LangChain integration with @langchain/anthropic
- Support for Claude Opus 4, Sonnet 4, Haiku 4, and Claude 3.x models
- Token usage tracking (input, output, cache creation, cache read)
- Cost and performance metrics monitoring
- Fire-and-forget async tracking (non-blocking)
- Circuit breaker for Revenium API resilience
- Tool metering support (meterTool, reportToolCall, setToolContext)
- Streaming support with per-chunk token tracking
- Comprehensive test suite (281 tests across 15 test files)

[1.0.2]: https://github.com/revenium/revenium-middleware-anthropic-n8n/releases/tag/v1.0.2
[1.0.1]: https://github.com/revenium/revenium-middleware-anthropic-n8n/releases/tag/v1.0.1
