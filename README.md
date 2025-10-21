# Manus Support Bot

A simple Cloudflare Worker that integrates Manus API with Slack. It creates tasks, polls for completion every 30 seconds, and posts results to Slack.

## Features

- Creates Manus tasks using OpenAI SDK compatibility
- Polls task status every 30 seconds
- Waits 10 seconds after completion for final results
- Posts updates to Slack channel

## Setup

### 1. Install Dependencies

```bash
npm install
```

### 2. Configure Environment Variables

Set your secrets using Wrangler CLI:

```bash
wrangler secret put MANUS_API_KEY
wrangler secret put SLACK_BOT_TOKEN
wrangler secret put SLACK_CHANNEL_ID
```

Or add them to `wrangler.toml` for local development (don't commit secrets!):

```toml
[vars]
MANUS_API_KEY = "your-manus-api-key"
SLACK_BOT_TOKEN = "xoxb-your-slack-bot-token"
SLACK_CHANNEL_ID = "C1234567890"
```

### 3. Deploy

```bash
npm run deploy
```

## Usage

Send a POST request to your worker with a prompt:

```bash
curl -X POST https://your-worker.workers.dev \
  -H "Content-Type: application/json" \
  -d '{"prompt": "Your task prompt here"}'
```

The worker will:
1. Create a Manus task
2. Post initial status to Slack
3. Poll every 30 seconds until completed
4. Wait 10 seconds after completion
5. Post final results to Slack

## Example Prompt

```json
{
  "prompt": "You're a customer service representative analyzing user feedback.\n\nSESSION URL: https://manus.im/share/jwT8rQ7e1Ivrp6sZFSXoc7?replay=1\n\nINSTRUCTIONS:\n1. Extract the sessionId from the URL above\n2. Use these API endpoint patterns to fetch session data:\n   - Session files: https://api.manus.im/api/chat/getSessionFilesV2?sessionId={SESSION_ID}&type=shared\n   - Session chat: https://api.manus.im/api/chat/getSessionV2?sessionId={SESSION_ID}&type=shared&getFirstSegment=true\n\n3. Analyze the user's security concerns\n4. Review this proposed solution: https://1password.com/solutions/agentic-ai\n\nOUTPUT:\n- One paragraph executive summary\n- Detailed report.md with recommendations"
}
```

## API Response

```json
{
  "success": true,
  "taskId": "abc123",
  "taskUrl": "https://manus.im/app/abc123",
  "status": "completed",
  "result": "Task output text..."
}
```

## Requirements

- Cloudflare Workers account
- Manus API key (get from https://manus.im)
- Slack Bot Token with `chat:write` scope
- Slack Channel ID where bot is added

