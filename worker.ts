import OpenAI from 'openai';

interface Env {
  MANUS_API_KEY: string;
  SLACK_BOT_TOKEN: string;
  SLACK_CHANNEL_ID: string;
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    // Only accept POST requests
    if (request.method !== 'POST') {
      return new Response('Method not allowed', { status: 405 });
    }

    try {
      const { prompt } = await request.json() as { prompt: string };

      if (!prompt) {
        return new Response('Missing prompt', { status: 400 });
      }

      // Initialize OpenAI client for Manus
      const client = new OpenAI({
        baseURL: 'https://api.manus.ai/v1',
        apiKey: '**',
        defaultHeaders: {
          'API_KEY': env.MANUS_API_KEY,
        },
      });

      // Create task
      const response = await client.responses.create({
        input: [
          {
            role: 'user',
            content: [
              {
                type: 'input_text',
                text: prompt,
              },
            ],
          },
        ],
        extra_body: {
          task_mode: 'agent',
          agent_profile: 'speed',
        },
      });

      const taskId = response.id;
      const taskUrl = response.metadata?.task_url || `https://manus.im/app/${taskId}`;

      // Post initial message to Slack
      await postToSlack(
        env.SLACK_BOT_TOKEN,
        env.SLACK_CHANNEL_ID,
        `🚀 Task started: ${taskUrl}\nStatus: ${response.status}`
      );

      // Poll task status every 30 seconds
      let task = response;
      while (task.status === 'running') {
        await sleep(30000); // 30 seconds
        task = await client.responses.retrieve(taskId);
        
        console.log(`Task ${taskId} status: ${task.status}`);
      }

      // Wait 10 seconds after completion
      await sleep(10000);
      
      // Get final result
      const finalTask = await client.responses.retrieve(taskId);

      // Extract assistant messages
      const assistantMessages = finalTask.output
        ?.filter((msg: any) => msg.role === 'assistant')
        .flatMap((msg: any) => 
          msg.content
            .filter((c: any) => c.type === 'output_text' && c.text)
            .map((c: any) => c.text)
        ) || [];

      const result = assistantMessages.join('\n\n') || 'No output generated';

      // Post final result to Slack
      await postToSlack(
        env.SLACK_BOT_TOKEN,
        env.SLACK_CHANNEL_ID,
        `✅ Task completed: ${taskUrl}\n\n*Result:*\n${result.substring(0, 2000)}${result.length > 2000 ? '...' : ''}`
      );

      return new Response(
        JSON.stringify({
          success: true,
          taskId,
          taskUrl,
          status: finalTask.status,
          result,
        }),
        {
          headers: { 'Content-Type': 'application/json' },
        }
      );
    } catch (error) {
      console.error('Error:', error);
      return new Response(
        JSON.stringify({
          success: false,
          error: error instanceof Error ? error.message : 'Unknown error',
        }),
        {
          status: 500,
          headers: { 'Content-Type': 'application/json' },
        }
      );
    }
  },
};

async function postToSlack(token: string, channel: string, text: string): Promise<void> {
  const response = await fetch('https://slack.com/api/chat.postMessage', {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      channel,
      text,
    }),
  });

  const data = await response.json();
  if (!data.ok) {
    console.error('Slack API error:', data.error);
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

