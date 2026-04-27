import { NextRequest } from 'next/server';
import { Buffer } from 'node:buffer';

// Simple token estimator (~4 chars/token)
function estimateTokens(text: string): number {
  const t = (text || '').replace(/\s+/g, ' ').trim();
  return t.length > 0 ? Math.ceil(t.length / 4) : 0;
}

// Natural TTS prefix
function getTTSPrefix(text: string): string {
  const lower = text.toLowerCase().trim();
  if (lower.includes('?') || lower.startsWith('what') || lower.startsWith('how')) {
    return "Here's what you asked:";
  }
  if (lower.startsWith('hello') || lower.startsWith('hi') || lower.startsWith('hey')) {
    return 'You said:';
  }
  if (lower.length > 50) return "Here's your text:";
  return 'Repeating:';
}

export async function POST(req: NextRequest) {
  try {
    const { messages, model, apiKey: apiKeyFromBody, voice } = await req.json();

    const apiKey =
      apiKeyFromBody ||
      process.env.OPEN_PROVIDER_API_KEY ||
      process.env.OPEN_PROVIDER_API_KEY_BACKUP ||
      'EKfz9oU-FsP-Kz4w';

    if (!model) {
      return Response.json({ error: 'Missing model id' }, { status: 400 });
    }

    // Sanitize messages
    const sanitized = (Array.isArray(messages) ? messages : [])
      .map((m: any) => ({
        role: ['system', 'user', 'assistant'].includes(m?.role) ? m.role : 'user',
        content: typeof m?.content === 'string' ? m.content : '',
      }))
      .slice(-8);

    const lastUser = sanitized.filter((m) => m.role === 'user').pop();
    let prompt = lastUser?.content || 'Hello';

    const isImageModel = ['flux', 'kontext', 'turbo'].includes(model);
    const isAudioModel = model === 'openai-audio';
    const isReasoningModel = model === 'deepseek-reasoning';

    /* =========================
       IMAGE MODELS (TOKEN OK)
       ========================= */
    if (isImageModel) {
      const imageUrl = `https://image.pollinations.ai/prompt/${encodeURIComponent(
        prompt,
      )}?model=${model}&width=1024&height=1024&nologo=true&token=${encodeURIComponent(apiKey)}`;

      return Response.json({
        text: `![image](${imageUrl})`,
        imageUrl,
        provider: 'open-provider',
        tokens: { total: estimateTokens(prompt), model },
      });
    }

    /* =========================
       AUDIO MODELS (TOKEN OK)
       ========================= */
    if (isAudioModel) {
      const tts = `${getTTSPrefix(prompt)} ${prompt}`;
      const encoded = encodeURIComponent(tts.slice(0, 800));
      const selectedVoice = voice || 'alloy';

      const audioUrl = `https://text.pollinations.ai/${encoded}?model=openai-audio&voice=${selectedVoice}&token=${encodeURIComponent(
        apiKey,
      )}`;

      const audioResp = await fetch(audioUrl);
      const buf = await audioResp.arrayBuffer();
      const base64 = Buffer.from(buf).toString('base64');

      return Response.json({
        text: `[AUDIO:data:audio/mpeg;base64,${base64}]`,
        provider: 'open-provider',
      });
    }

    /* =========================
       TEXT MODELS (NO TOKEN)
       ========================= */

    const textUrl = 'https://text.pollinations.ai/openai';

    const requestBody = {
      model,
      messages: sanitized,
      max_tokens: isReasoningModel ? 4000 : 2048,
    };

    const resp = await fetch(textUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': 'Open-Fiesta/1.0',
      },
      body: JSON.stringify(requestBody),
    });

    if (!resp.ok) {
      const err = await resp.text();
      return Response.json(
        {
          text: `Provider returned error [${resp.status}]`,
          error: err,
          provider: 'open-provider',
        },
        { status: resp.status },
      );
    }

    const raw = await resp.text();
    let data: any;

    try {
      data = JSON.parse(raw);
    } catch {
      data = { text: raw };
    }

    let text = '';

    if (typeof data === 'string') text = data;
    else if (data.text) text = data.text;
    else if (Array.isArray(data.choices)) {
      text = data.choices
        .map((c: any) => c?.message?.content || '')
        .filter(Boolean)
        .join('\n\n');
    }

    if (!text) text = 'No response generated.';

    return Response.json({
      text,
      raw: data,
      provider: 'open-provider',
      tokens: {
        total: sanitized.reduce((s, m) => s + estimateTokens(m.content), 0),
        model,
      },
    });
  } catch (e: any) {
    return Response.json(
      {
        text: 'Internal server error',
        error: e?.message || 'Unknown',
        provider: 'open-provider',
      },
      { status: 500 },
    );
  }
}
