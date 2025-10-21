interface Env {
  MANUS_API_KEY: string;
  SLACK_BOT_TOKEN: string;
}

interface SlackEvent {
  type: string;
  event: {
    type: string;
    text: string;
    user: string;
    channel: string;
    ts: string;
    thread_ts?: string;
  };
  challenge?: string;
}

interface SlackMessage {
  type: string;
  user: string;
  text: string;
  ts: string;
}

interface ManusTaskResponse {
  task_id: string;
  task_title: string;
  task_url: string;
}

interface ManusTaskStatus {
  id: string;
  status: 'pending' | 'running' | 'completed' | 'failed';
  output?: Array<{
    role: string;
    content: Array<{
      type: string;
      text?: string;
      fileUrl?: string;
      fileName?: string;
    }>;
  }>;
}

const PROMPT_TEMPLATE = `You are a customer service representative analyzing user feedback about a Manus session.

<thread_messages>
{{THREAD_CONTEXT}}
</thread_messages>

<instructions>
1. RESEARCH PHASE:
   - Identify all session URLs mentioned in the thread
   - Extract sessionId from each URL (format: https://manus.im/share/{SESSION_ID}?replay=1)
   - For each session, fetch data using these API endpoints:
     * Session files: https://api.manus.im/api/chat/getSessionFilesV2?sessionId={SESSION_ID}&type=shared
     * Session chat: https://api.manus.im/api/chat/getSessionV2?sessionId={SESSION_ID}&type=shared&getFirstSegment=true
   - Carefully examine the JSON responses to understand what happened

2. ANALYSIS PHASE:
   - Review the conversation thread to understand user concerns
   - Examine session data for errors, failures, or issues
   - Look for patterns: deployment errors, API failures, timeouts, etc.
   - Identify root causes based on actual session data

3. CRITICAL SAFETY RULES:
   - NEVER attempt to reproduce issues that involve:
     * Logging into websites or services
     * Accessing customer credentials or sensitive data
     * Making payments or financial transactions
     * Any operation requiring user authentication
   - If the issue requires these actions, note it in recommendations instead

4. OUTPUT REQUIREMENTS:
   - Cite specific timestamps, error messages, and events from session data
   - Quote relevant parts of the session - don't just summarize
   - Provide actionable insights based on actual data
</instructions>

<output_format>
Provide:

1. EXECUTIVE SUMMARY (one paragraph with specific citations)
   Example: "At 14:32 UTC, user reported deployment failure in session XmCKAyBo9mXWWXxqLbNQAR..."

2. DETAILED REPORT (report.md format):
   
   ## Timeline of Events
   - [Timestamp]: [Specific event from session data]
   - [Timestamp]: [Error message or issue]
   
   ## Root Cause Analysis
   - What went wrong (with evidence from session)
   - Why it happened
   - Contributing factors
   
   ## Specific Findings
   - Error messages (quoted from session)
   - Failed operations
   - System behavior
   
   ## Recommendations
   - Immediate actions
   - Preventive measures
   - Items that require customer action (e.g., login, credentials)
</output_format>`;

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    console.log('Worker received request:', request.method, request.url);
    
    if (request.method === 'POST') {
      const body = await request.json() as SlackEvent;
      console.log('Received Slack event:', JSON.stringify(body, null, 2));
      
      // Slack URL verification
      if (body.challenge) {
        console.log('Responding to challenge:', body.challenge);
        return new Response(body.challenge, {
          headers: { 'Content-Type': 'text/plain' },
        });
      }

      // Handle app_mention event
      if (body.type === 'event_callback' && body.event?.type === 'app_mention') {
        console.log('App mention detected!');
        const event = body.event;
        const channel = event.channel;
        const threadTs = event.thread_ts || event.ts;
        
        console.log('Channel:', channel, 'ThreadTs:', threadTs);
        
        // Use waitUntil to process in background
        ctx.waitUntil(handleManusTask(env, channel, threadTs));
        
        return new Response('OK', { status: 200 });
      }
      
      console.log('Event type not handled:', body.type, body.event?.type);
    }

    return new Response('Manus Support Bot - Ready', { status: 200 });
  },
};

async function getThreadMessages(
  token: string,
  channel: string,
  threadTs: string
): Promise<string> {
  console.log('Fetching thread messages for:', channel, threadTs);
  
  const response = await fetch(
    `https://slack.com/api/conversations.replies?channel=${channel}&ts=${threadTs}`,
    {
      headers: {
        'Authorization': `Bearer ${token}`,
      },
    }
  );

  const data = await response.json() as { ok: boolean; messages?: SlackMessage[]; error?: string };
  
  if (!data.ok || !data.messages) {
    console.error('Failed to fetch thread:', data.error);
    return 'Unable to fetch thread messages';
  }

  return data.messages
    .map((msg, idx) => {
      const cleanText = msg.text.replace(/<@[A-Z0-9]+>/g, '').trim();
      return `<message index="${idx + 1}" user_id="${msg.user}" timestamp="${msg.ts}">
${cleanText}
</message>`;
    })
    .join('\n\n');
}

async function createManusTask(apiKey: string, prompt: string): Promise<ManusTaskResponse> {
  const response = await fetch('https://api.manus.ai/v1/tasks', {
    method: 'POST',
    headers: {
      'API_KEY': apiKey,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      prompt,
      taskMode: 'agent',
      agentProfile: 'speed',
    }),
  });

  if (!response.ok) {
    throw new Error(`Manus API error: ${response.statusText}`);
  }

  return await response.json();
}

async function getTaskStatus(apiKey: string, taskId: string): Promise<ManusTaskStatus> {
  const response = await fetch(`https://api.manus.ai/v1/tasks/${taskId}`, {
    method: 'GET',
    headers: {
      'API_KEY': apiKey,
    },
  });

  if (!response.ok) {
    throw new Error(`Manus API error: ${response.statusText}`);
  }

  return await response.json();
}

async function handleManusTask(
  env: Env,
  channel: string,
  threadTs: string
): Promise<void> {
  try {
    console.log('Starting handleManusTask');
    
    // Add reaction to show we're processing
    await addReaction(env.SLACK_BOT_TOKEN, channel, threadTs, 'hourglass_flowing_sand');

    // Get full thread context
    const threadContext = await getThreadMessages(env.SLACK_BOT_TOKEN, channel, threadTs);
    console.log('Thread context:', threadContext);

    // Create prompt with thread context
    const prompt = PROMPT_TEMPLATE.replace('{{THREAD_CONTEXT}}', threadContext);

    // Create task
    console.log('Creating Manus task');
    const taskResponse = await createManusTask(env.MANUS_API_KEY, prompt);
    const taskId = taskResponse.task_id;
    const taskUrl = taskResponse.task_url;
    
    console.log('Task created:', taskId, taskUrl);

    // Post initial message
    await postMessage(
      env.SLACK_BOT_TOKEN,
      channel,
      `🚀 Task started: ${taskUrl}`,
      threadTs
    );

    // Poll task status every 30 seconds
    console.log('Starting polling loop');
    let task = await getTaskStatus(env.MANUS_API_KEY, taskId);
    let pollCount = 0;
    
    while (task.status === 'running' || task.status === 'pending') {
      await sleep(30000);
      pollCount++;
      console.log(`Polling attempt ${pollCount}`);
      task = await getTaskStatus(env.MANUS_API_KEY, taskId);
      console.log(`Task ${taskId} status: ${task.status}`);
    }

    // Wait 10 seconds after completion
    console.log('Task completed, waiting 10s');
    await sleep(10000);
    
    // Get final result
    console.log('Fetching final result');
    const finalTask = await getTaskStatus(env.MANUS_API_KEY, taskId);

    // Extract assistant messages
    const output = finalTask.output || [];
    const assistantMessages = output
      .filter((msg) => msg.role === 'assistant')
      .flatMap((msg) => {
        return msg.content
          .filter((c) => c.type === 'output_text' && c.text)
          .map((c) => c.text!);
      });

    const result = assistantMessages.join('\n\n') || 'No output generated';
    console.log('Result length:', result.length);

    // Remove hourglass reaction
    await removeReaction(env.SLACK_BOT_TOKEN, channel, threadTs, 'hourglass_flowing_sand');
    
    // Add checkmark reaction
    await addReaction(env.SLACK_BOT_TOKEN, channel, threadTs, 'white_check_mark');

    // Upload files if any
    const files = output
      .filter((msg) => msg.role === 'assistant')
      .flatMap((msg) => {
        return msg.content
          .filter((c) => c.type === 'output_file' && c.fileUrl)
          .map((c) => ({ url: c.fileUrl!, name: c.fileName || 'file' }));
      });

    console.log('Files to upload:', files.length);

    // Post final result
    const resultText = `✅ Task completed: ${taskUrl}\n\n*Result:*\n${result}`;
    
    if (files.length > 0) {
      // Upload files to Slack
      for (const file of files) {
        await uploadFileToSlack(
          env.SLACK_BOT_TOKEN,
          channel,
          file.url,
          file.name,
          threadTs
        );
      }
      
      await postMessage(
        env.SLACK_BOT_TOKEN,
        channel,
        resultText + `\n\n📎 ${files.length} file(s) attached above`,
        threadTs
      );
    } else {
      await postMessage(
        env.SLACK_BOT_TOKEN,
        channel,
        resultText,
        threadTs
      );
    }

    console.log('handleManusTask completed successfully');
  } catch (error) {
    console.error('Error in handleManusTask:', error);
    await postMessage(
      env.SLACK_BOT_TOKEN,
      channel,
      `❌ Error: ${error instanceof Error ? error.message : 'Unknown error'}`,
      threadTs
    );
  }
}

async function postMessage(
  token: string,
  channel: string,
  text: string,
  threadTs?: string
): Promise<void> {
  const response = await fetch('https://slack.com/api/chat.postMessage', {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      channel,
      text,
      thread_ts: threadTs,
    }),
  });

  const data = await response.json();
  console.log('Post message response:', JSON.stringify(data, null, 2));
  if (!data.ok) {
    console.error('Slack API error:', data.error);
  }
}

async function addReaction(
  token: string,
  channel: string,
  timestamp: string,
  name: string
): Promise<void> {
  await fetch('https://slack.com/api/reactions.add', {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      channel,
      timestamp,
      name,
    }),
  });
}

async function removeReaction(
  token: string,
  channel: string,
  timestamp: string,
  name: string
): Promise<void> {
  await fetch('https://slack.com/api/reactions.remove', {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      channel,
      timestamp,
      name,
    }),
  });
}

async function uploadFileToSlack(
  token: string,
  channel: string,
  fileUrl: string,
  fileName: string,
  threadTs?: string
): Promise<void> {
  try {
    // Download file from URL
    const fileResponse = await fetch(fileUrl);
    if (!fileResponse.ok) {
      console.error('Failed to download file:', fileUrl);
      return;
    }

    const fileBlob = await fileResponse.blob();
    const formData = new FormData();
    formData.append('file', fileBlob, fileName);
    formData.append('channels', channel);
    if (threadTs) {
      formData.append('thread_ts', threadTs);
    }

    const response = await fetch('https://slack.com/api/files.upload', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${token}`,
      },
      body: formData,
    });

    const data = await response.json();
    console.log('Upload file response:', JSON.stringify(data, null, 2));
    if (!data.ok) {
      console.error('Slack file upload error:', data.error);
    }
  } catch (error) {
    console.error('Error uploading file to Slack:', error);
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

