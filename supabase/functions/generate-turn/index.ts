// @ts-expect-error Deno Edge Runtime resolves npm: specifiers natively
import { createClient } from 'npm:@supabase/supabase-js@2';

declare const Deno: {
  env: {
    get(key: string): string | undefined;
  };
  serve(handler: (req: Request) => Response | Promise<Response>): void;
};

interface GenerateTurnRequest {
  roomId: string;
  turnNumber: number;
  playerName: string;
  prompt: string;
}

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_PROMPT_LENGTH = 250;
const MAX_PLAYER_NAME_LENGTH = 32;
const MIN_TURN_INTERVAL_MS = 1500;

interface GenerateTurnResponse {
  publicUrl: string;
  turnNumber: number;
  status: 'playing' | 'finished';
}

const corsHeaders: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

function jsonResponse(body: Record<string, unknown>, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...corsHeaders,
      'Content-Type': 'application/json',
    },
  });
}

// ---------------------------------------------------------------------------
// Base64 helpers (chunk-safe, never spreads large Uint8Arrays onto call stack)
// ---------------------------------------------------------------------------

function uint8ArrayToBase64(bytes: Uint8Array): string {
  const chunkSize = 32768;
  const chunks: string[] = [];
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    const end = Math.min(offset + chunkSize, bytes.length);
    let binary = '';
    for (let i = offset; i < end; i++) {
      binary += String.fromCharCode(bytes[i]);
    }
    chunks.push(binary);
  }
  return btoa(chunks.join(''));
}

function base64ToUint8Array(base64: string): Uint8Array {
  const clean = base64.replace(/\s+/g, '');
  const binary = atob(clean);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

// ---------------------------------------------------------------------------
// In-memory 256x256 placeholder doodle PNG generator (zero external fetches)
// Uses Web Streams CompressionStream('deflate') + standard IEEE CRC32 chunks
// ---------------------------------------------------------------------------

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    c = CRC32_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function writeUint32BE(target: Uint8Array, offset: number, value: number): void {
  target[offset] = (value >>> 24) & 0xff;
  target[offset + 1] = (value >>> 16) & 0xff;
  target[offset + 2] = (value >>> 8) & 0xff;
  target[offset + 3] = value & 0xff;
}

function makePngChunk(type: string, data: Uint8Array): Uint8Array {
  const chunk = new Uint8Array(4 + 4 + data.length + 4);
  writeUint32BE(chunk, 0, data.length);
  chunk[4] = type.charCodeAt(0);
  chunk[5] = type.charCodeAt(1);
  chunk[6] = type.charCodeAt(2);
  chunk[7] = type.charCodeAt(3);
  chunk.set(data, 8);
  const crcInput = chunk.subarray(4, 8 + data.length);
  writeUint32BE(chunk, 8 + data.length, crc32(crcInput));
  return chunk;
}

async function zlibDeflate(raw: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([raw as BlobPart])
    .stream()
    .pipeThrough(new CompressionStream('deflate'));
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let totalLength = 0;

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    if (value) {
      chunks.push(value);
      totalLength += value.length;
    }
  }

  const out = new Uint8Array(totalLength);
  let offset = 0;
  for (const part of chunks) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

function hashString(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

async function generateMockDoodlePng(turnNumber: number, prompt: string): Promise<Uint8Array> {
  const width = 256;
  const height = 256;
  const stride = 1 + width * 3;
  const raw = new Uint8Array(height * stride);

  // Fill white sketch-paper background (#FCFBF7) and set PNG filter byte = 0 per row
  for (let y = 0; y < height; y++) {
    const rowOffset = y * stride;
    raw[rowOffset] = 0; // Filter type 0 (None)
    for (let x = 0; x < width; x++) {
      const px = rowOffset + 1 + x * 3;
      raw[px] = 252;
      raw[px + 1] = 251;
      raw[px + 2] = 247;
    }
  }

  const setPixel = (x: number, y: number, r: number, g: number, b: number) => {
    const ix = Math.round(x);
    const iy = Math.round(y);
    if (ix < 0 || ix >= width || iy < 0 || iy >= height) return;
    const idx = iy * stride + 1 + ix * 3;
    raw[idx] = r;
    raw[idx + 1] = g;
    raw[idx + 2] = b;
  };

  const drawDot = (cx: number, cy: number, radius: number, color: [number, number, number]) => {
    const r2 = radius * radius;
    const minY = Math.max(0, Math.floor(cy - radius));
    const maxY = Math.min(height - 1, Math.ceil(cy + radius));
    const minX = Math.max(0, Math.floor(cx - radius));
    const maxX = Math.min(width - 1, Math.ceil(cx + radius));
    for (let y = minY; y <= maxY; y++) {
      for (let x = minX; x <= maxX; x++) {
        const dx = x - cx;
        const dy = y - cy;
        if (dx * dx + dy * dy <= r2) {
          setPixel(x, y, color[0], color[1], color[2]);
        }
      }
    }
  };

  const drawStroke = (
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    radius: number,
    color: [number, number, number],
  ) => {
    const steps = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0) * 1.5));
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      drawDot(x0 + (x1 - x0) * t, y0 + (y1 - y0) * t, radius, color);
    }
  };

  const drawWobblyCircle = (
    cx: number,
    cy: number,
    radius: number,
    wobble: number,
    phase: number,
    thickness: number,
    color: [number, number, number],
  ) => {
    const steps = 120;
    let prevX = 0;
    let prevY = 0;
    for (let i = 0; i <= steps; i++) {
      const a = (i / steps) * Math.PI * 2;
      const r = radius + Math.sin(a * 5 + phase) * wobble;
      const x = cx + Math.cos(a) * r;
      const y = cy + Math.sin(a) * r;
      if (i > 0) {
        drawStroke(prevX, prevY, x, y, thickness, color);
      }
      prevX = x;
      prevY = y;
    }
  };

  const drawSquiggle = (
    startX: number,
    startY: number,
    endX: number,
    endY: number,
    amp: number,
    freq: number,
    phase: number,
    thickness: number,
    color: [number, number, number],
  ) => {
    const steps = 64;
    const dx = endX - startX;
    const dy = endY - startY;
    const len = Math.max(1, Math.hypot(dx, dy));
    const nx = -dy / len;
    const ny = dx / len;
    let prevX = startX;
    let prevY = startY;
    for (let i = 1; i <= steps; i++) {
      const t = i / steps;
      const wave = Math.sin(t * Math.PI * freq + phase) * amp;
      const x = startX + dx * t + nx * wave;
      const y = startY + dy * t + ny * wave;
      drawStroke(prevX, prevY, x, y, thickness, color);
      prevX = x;
      prevY = y;
    }
  };

  // Subtle light-gray notebook sketch border
  const borderCol: [number, number, number] = [214, 211, 204];
  drawStroke(10, 10, 245, 10, 1.2, borderCol);
  drawStroke(245, 10, 245, 245, 1.2, borderCol);
  drawStroke(245, 245, 10, 245, 1.2, borderCol);
  drawStroke(10, 245, 10, 10, 1.2, borderCol);

  // Distinct bold marker palette per turn
  const palette: [number, number, number][] = [
    [225, 29, 72],   // Turn 0: Crimson marker
    [37, 99, 235],   // Turn 1: Cobalt marker
    [5, 150, 105],   // Turn 2: Emerald marker
    [217, 119, 6],   // Turn 3: Amber marker
    [124, 58, 237],  // Turn 4: Violet marker
    [8, 145, 178],   // Turn 5: Teal marker
    [219, 39, 119],  // Turn 6: Magenta marker
    [24, 24, 27],    // Turn 7: Charcoal marker
  ];

  const safeTurn = Math.max(0, Math.floor(turnNumber));
  const seed = hashString(`${prompt}:${safeTurn}`);
  const layers = Math.min(safeTurn + 1, 12);

  // Draw cumulative marker-style doodle elements so each turn visibly builds on the sketch
  for (let layer = 0; layer < layers; layer++) {
    const color = palette[layer % palette.length];
    const variant = layer % 8;

    if (variant === 0) {
      // Base character head + goofy eyes & grin
      drawWobblyCircle(128, 126, 46, 3.5, 0.4, 3.2, color);
      drawDot(112, 114, 5.5, color);
      drawDot(144, 114, 5.5, color);
      drawSquiggle(108, 140, 148, 140, 8, 1, 0, 2.8, color);
    } else if (variant === 1) {
      // Bold diagonal marker stripes in upper corners + crown/hat zig-zag
      drawStroke(24, 52, 56, 20, 3.5, color);
      drawStroke(24, 72, 76, 20, 3.5, color);
      drawStroke(96, 80, 112, 46, 3.2, color);
      drawStroke(112, 46, 128, 72, 3.2, color);
      drawStroke(128, 72, 144, 44, 3.2, color);
      drawStroke(144, 44, 160, 80, 3.2, color);
      drawStroke(94, 80, 162, 80, 3.2, color);
    } else if (variant === 2) {
      // Chaotic starburst on right + wavy ground line
      const bx = 204;
      const by = 68;
      for (let ray = 0; ray < 8; ray++) {
        const a = (ray / 8) * Math.PI * 2;
        drawStroke(
          bx + Math.cos(a) * 8,
          by + Math.sin(a) * 8,
          bx + Math.cos(a) * 26,
          by + Math.sin(a) * 26,
          2.6,
          color,
        );
      }
      drawSquiggle(28, 214, 228, 214, 9, 5, 0.5, 3.2, color);
    } else if (variant === 3) {
      // Goofy arms + floating doodle cloud on left
      drawSquiggle(82, 136, 34, 114, 7, 3, 1.2, 3.0, color);
      drawSquiggle(174, 136, 222, 118, 7, 3, 2.1, 3.0, color);
      drawWobblyCircle(56, 176, 20, 4, 1.5, 2.6, color);
    } else if (variant === 4) {
      // Lightning bolt + bottom-right stripes
      drawStroke(200, 132, 182, 164, 3.2, color);
      drawStroke(182, 164, 204, 164, 3.2, color);
      drawStroke(204, 164, 186, 198, 3.2, color);
      drawStroke(196, 236, 236, 196, 3.5, color);
      drawStroke(214, 236, 236, 214, 3.5, color);
    } else if (variant === 5) {
      // Dramatic spiral + confetti dots
      const cx = 64;
      const cy = 68;
      let px = cx;
      let py = cy;
      for (let i = 1; i <= 50; i++) {
        const a = i * 0.35;
        const r = i * 0.45;
        const nx = cx + Math.cos(a) * r;
        const ny = cy + Math.sin(a) * r;
        drawStroke(px, py, nx, ny, 2.2, color);
        px = nx;
        py = ny;
      }
      drawDot(178, 42, 6, color);
      drawDot(224, 168, 6, color);
      drawDot(42, 226, 6, color);
    } else if (variant === 6) {
      // Speech bubble + exclamation mark
      drawWobblyCircle(198, 100, 22, 2.5, 2.4, 2.6, color);
      drawStroke(198, 88, 198, 102, 2.8, color);
      drawDot(198, 110, 3.0, color);
    } else {
      // Bold ink frame accents + crossed motion lines
      drawStroke(22, 22, 46, 22, 3.5, color);
      drawStroke(22, 22, 22, 46, 3.5, color);
      drawStroke(234, 234, 210, 234, 3.5, color);
      drawStroke(234, 234, 234, 210, 3.5, color);
      drawSquiggle(88, 188, 168, 188, 6, 4, 0.8, 3.0, color);
    }
  }

  // Prompt-seeded unique marker accent squiggle in current turn's signature color
  const activeColor = palette[safeTurn % palette.length];
  const sx = 36 + (seed % 70);
  const sy = 28 + ((seed >>> 8) % 36);
  const ex = 150 + ((seed >>> 16) % 70);
  const ey = 28 + ((seed >>> 22) % 36);
  drawSquiggle(sx, sy, ex, ey, 5 + (seed % 5), 3 + (safeTurn % 3), (seed % 6) * 0.5, 2.4, activeColor);

  // Turn tally marks along the bottom edge so each exhibit is unmistakably distinct
  const tallyCount = Math.min(safeTurn + 1, 10);
  for (let t = 0; t < tallyCount; t++) {
    const tx = 26 + t * 14;
    drawStroke(tx, 230, tx + 4, 240, 2.2, palette[t % palette.length]);
  }

  // Build PNG signature + IHDR + IDAT + IEND chunks
  const signature = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);

  const ihdrData = new Uint8Array(13);
  writeUint32BE(ihdrData, 0, width);
  writeUint32BE(ihdrData, 4, height);
  ihdrData[8] = 8; // Bit depth: 8
  ihdrData[9] = 2; // Color type: 2 (Truecolor RGB)
  ihdrData[10] = 0; // Compression: deflate
  ihdrData[11] = 0; // Filter: adaptive
  ihdrData[12] = 0; // Interlace: none

  const compressed = await zlibDeflate(raw);

  const ihdr = makePngChunk('IHDR', ihdrData);
  const idat = makePngChunk('IDAT', compressed);
  const iend = makePngChunk('IEND', new Uint8Array(0));

  const png = new Uint8Array(signature.length + ihdr.length + idat.length + iend.length);
  let offset = 0;
  png.set(signature, offset);
  offset += signature.length;
  png.set(ihdr, offset);
  offset += ihdr.length;
  png.set(idat, offset);
  offset += idat.length;
  png.set(iend, offset);

  return png;
}

// ---------------------------------------------------------------------------
// Live Gemini image generation / editing path
// ---------------------------------------------------------------------------

interface GeneratedImageResult {
  bytes: Uint8Array;
  mimeType: string;
  extension: string;
}

function extensionFromMimeType(mimeType: string): string {
  const normalized = mimeType.toLowerCase();
  if (normalized.includes('jpeg') || normalized.includes('jpg')) return 'jpg';
  if (normalized.includes('webp')) return 'webp';
  return 'png';
}

async function generateGeminiDoodle(
  turnNumber: number,
  prompt: string,
  previousImageUrl?: string | null,
): Promise<GeneratedImageResult> {
  const geminiApiKey = Deno.env.get('GEMINI_API_KEY')?.trim();
  if (!geminiApiKey) {
    throw new Error('GEMINI_API_KEY is not configured in Edge Function secrets');
  }

  const model = (Deno.env.get('GEMINI_IMAGE_MODEL') ?? 'gemini-2.5-flash-image').trim();
  const parts: Record<string, unknown>[] = [];

  if (turnNumber === 0 || !previousImageUrl) {
    parts.push({
      text: `Draw a whimsical hand-drawn marker doodle on white paper of: ${prompt}. Keep it bold, clean, and funny.`,
    });
  } else {
    const prevResp = await fetch(previousImageUrl);
    if (!prevResp.ok) {
      throw new Error(
        `Failed to fetch previousImageUrl (${prevResp.status} ${prevResp.statusText})`,
      );
    }

    const prevContentType =
      prevResp.headers.get('content-type')?.split(';')[0]?.trim() || 'image/png';
    const prevBytes = new Uint8Array(await prevResp.arrayBuffer());
    const prevBase64 = uint8ArrayToBase64(prevBytes);

    parts.push({
      inline_data: {
        mime_type: prevContentType,
        data: prevBase64,
      },
    });
    parts.push({
      text: `Edit this whimsical hand-drawn marker doodle on white paper by adding: ${prompt}. Keep the chaotic hand-drawn doodle style.`,
    });
  }

  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
    model,
  )}:generateContent`;

  const geminiResp = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-goog-api-key': geminiApiKey,
    },
    body: JSON.stringify({
      contents: [
        {
          role: 'user',
          parts,
        },
      ],
      generationConfig: {
        responseModalities: ['TEXT', 'IMAGE'],
      },
    }),
  });

  if (!geminiResp.ok) {
    const errText = await geminiResp.text().catch(() => '');
    throw new Error(
      `Gemini API error (${geminiResp.status}): ${errText.slice(0, 500) || geminiResp.statusText}`,
    );
  }

  const payload = await geminiResp.json();
  const responseParts: Record<string, unknown>[] =
    payload?.candidates?.[0]?.content?.parts ?? [];

  let imageBase64: string | null = null;
  let imageMimeType = 'image/png';

  for (const part of responseParts) {
    const inlineCamel = part?.inlineData as
      | { data?: string; mimeType?: string }
      | undefined;
    const inlineSnake = part?.inline_data as
      | { data?: string; mime_type?: string }
      | undefined;

    if (inlineCamel?.data) {
      imageBase64 = inlineCamel.data;
      imageMimeType = inlineCamel.mimeType || 'image/png';
      break;
    }
    if (inlineSnake?.data) {
      imageBase64 = inlineSnake.data;
      imageMimeType = inlineSnake.mime_type || 'image/png';
      break;
    }
  }

  if (!imageBase64) {
    const finishReason = payload?.candidates?.[0]?.finishReason ?? 'UNKNOWN';
    throw new Error(
      `Gemini did not return an image part (finishReason: ${finishReason})`,
    );
  }

  return {
    bytes: base64ToUint8Array(imageBase64),
    mimeType: imageMimeType,
    extension: extensionFromMimeType(imageMimeType),
  };
}

// ---------------------------------------------------------------------------
// Edge Function HTTP entrypoint
// ---------------------------------------------------------------------------

Deno.serve(async (req: Request): Promise<Response> => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { status: 200, headers: corsHeaders });
  }

  if (req.method !== 'POST') {
    return jsonResponse({ error: `Method ${req.method} not allowed` }, 405);
  }

  try {
    const supabaseUrl = Deno.env.get('SUPABASE_URL');
    const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
    if (!supabaseUrl || !serviceRoleKey) {
      return jsonResponse(
        { error: 'Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY environment variables' },
        500,
      );
    }

    const authHeader = req.headers.get('Authorization') ?? '';
    const bearerMatch = authHeader.match(/^Bearer\s+(.+)$/i);
    const accessToken = bearerMatch?.[1]?.trim();

    if (!accessToken) {
      return jsonResponse(
        { error: 'Authentication required. Please refresh and rejoin the case.' },
        401,
      );
    }

    const supabase = createClient(supabaseUrl, serviceRoleKey, {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
      },
    });

    // Verify the caller is a real authenticated (or anonymous) Supabase Auth user,
    // not an unauthenticated client sending only the public anon key.
    const { data: userData, error: userError } = await supabase.auth.getUser(accessToken);
    if (userError || !userData?.user?.id) {
      return jsonResponse(
        { error: 'Invalid or expired session. Please refresh and rejoin the case.' },
        401,
      );
    }

    const body = (await req.json()) as Partial<GenerateTurnRequest>;
    const roomId = typeof body.roomId === 'string' ? body.roomId.trim() : '';
    const turnNumber =
      typeof body.turnNumber === 'number' && Number.isInteger(body.turnNumber)
        ? body.turnNumber
        : NaN;
    const playerName =
      typeof body.playerName === 'string' ? body.playerName.trim() : '';
    const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : '';

    if (!roomId || !UUID_REGEX.test(roomId)) {
      return jsonResponse({ error: 'Invalid roomId.' }, 400);
    }

    if (Number.isNaN(turnNumber) || turnNumber < 0) {
      return jsonResponse({ error: 'Invalid turnNumber.' }, 400);
    }

    if (!playerName || playerName.length > MAX_PLAYER_NAME_LENGTH) {
      return jsonResponse(
        { error: `playerName must be between 1 and ${MAX_PLAYER_NAME_LENGTH} characters.` },
        400,
      );
    }

    if (!prompt || prompt.length > MAX_PROMPT_LENGTH) {
      return jsonResponse(
        { error: `prompt must be between 1 and ${MAX_PROMPT_LENGTH} characters.` },
        400,
      );
    }

    // Verify room state, turn sequence, and active player BEFORE spending AI quota
    const { data: existingRoom, error: roomCheckError } = await supabase
      .from('rooms')
      .select('id, max_turns, current_turn, turn_offset, status, player_order')
      .eq('id', roomId)
      .single();

    if (roomCheckError || !existingRoom) {
      return jsonResponse({ error: 'Case File not found.' }, 404);
    }

    if (existingRoom.status !== 'playing') {
      return jsonResponse(
        { error: 'This case is not currently accepting turns.' },
        409,
      );
    }

    if (existingRoom.current_turn !== turnNumber) {
      return jsonResponse(
        { error: 'Turn is out of sync. Refreshing latest sketch.' },
        409,
      );
    }

    if (turnNumber >= existingRoom.max_turns) {
      return jsonResponse(
        { error: 'This case has already reached its maximum number of exhibits.' },
        409,
      );
    }

    const playerOrder: string[] = Array.isArray(existingRoom.player_order)
      ? existingRoom.player_order
      : [];
    if (playerOrder.length === 0) {
      return jsonResponse({ error: 'Room has no active player order.' }, 409);
    }

    const turnOffset =
      typeof existingRoom.turn_offset === 'number' && existingRoom.turn_offset >= 0
        ? existingRoom.turn_offset
        : 0;
    const expectedPlayer =
      playerOrder[(existingRoom.current_turn + turnOffset) % playerOrder.length];
    if (expectedPlayer !== playerName) {
      return jsonResponse(
        { error: `It is currently ${expectedPlayer}'s turn.` },
        403,
      );
    }

    // Server-side lookup of previous exhibit image URL (eliminates client-supplied SSRF)
    let previousImageUrl: string | null = null;
    if (turnNumber > 0) {
      const { data: prevTurn, error: prevTurnError } = await supabase
        .from('turns')
        .select('image_url, created_at')
        .eq('room_id', roomId)
        .eq('turn_number', turnNumber - 1)
        .maybeSingle();

      if (prevTurnError || !prevTurn?.image_url) {
        return jsonResponse(
          { error: 'Previous exhibit could not be found. Please retry.' },
          409,
        );
      }

      const prevCreatedMs = Date.parse(prevTurn.created_at);
      if (!Number.isNaN(prevCreatedMs) && Date.now() - prevCreatedMs < MIN_TURN_INTERVAL_MS) {
        return jsonResponse(
          { error: 'Slow down, detective — wait a moment before committing the next exhibit.' },
          429,
        );
      }

      const allowedPrefix = `${supabaseUrl.replace(/\/+$/, '')}/storage/v1/object/public/drawings/`;
      if (!prevTurn.image_url.startsWith(allowedPrefix)) {
        return jsonResponse(
          { error: 'Previous exhibit URL failed integrity verification.' },
          400,
        );
      }

      previousImageUrl = prevTurn.image_url;
    }

    const mockAiEnv = Deno.env.get('MOCK_AI')?.trim().toLowerCase();
    const isMock = mockAiEnv
      ? mockAiEnv === 'true'
      : !Deno.env.get('GEMINI_API_KEY')?.trim();

    let imageBytes: Uint8Array;
    let contentType: string;
    let extension: string;

    if (isMock) {
      imageBytes = await generateMockDoodlePng(turnNumber, prompt);
      contentType = 'image/png';
      extension = 'png';
    } else {
      const generated = await generateGeminiDoodle(
        turnNumber,
        prompt,
        previousImageUrl,
      );
      imageBytes = generated.bytes;
      contentType = generated.mimeType;
      extension = generated.extension;
    }

    const filePath = `${roomId}/turn-${turnNumber}-${Date.now()}.${extension}`;

    const { error: uploadError } = await supabase.storage
      .from('drawings')
      .upload(filePath, imageBytes, {
        contentType,
        upsert: true,
      });

    if (uploadError) {
      throw new Error(`Storage upload failed: ${uploadError.message}`);
    }

    const { data: publicUrlData } = supabase.storage
      .from('drawings')
      .getPublicUrl(filePath);

    const publicUrl = publicUrlData.publicUrl;

    const { error: insertTurnError } = await supabase.from('turns').insert({
      room_id: roomId,
      turn_number: turnNumber,
      player_name: playerName,
      prompt,
      image_url: publicUrl,
    });

    if (insertTurnError) {
      if (insertTurnError.code === '23505') {
        return jsonResponse(
          { error: 'This exhibit was already filed. Syncing latest sketch.' },
          409,
        );
      }
      throw new Error(`Failed to insert turn record: ${insertTurnError.message}`);
    }

    // Always read latest max_turns from rooms before updating status
    const { data: room, error: roomReadError } = await supabase
      .from('rooms')
      .select('id, current_turn, max_turns')
      .eq('id', roomId)
      .single();

    if (roomReadError || !room) {
      throw new Error(
        `Failed to read room max_turns: ${roomReadError?.message ?? 'room missing'}`,
      );
    }

    const nextTurn = turnNumber + 1;
    const nextStatus: 'playing' | 'finished' =
      nextTurn >= room.max_turns ? 'finished' : 'playing';

    const { error: updateRoomError } = await supabase
      .from('rooms')
      .update({
        current_turn: nextTurn,
        status: nextStatus,
      })
      .eq('id', roomId)
      .eq('current_turn', turnNumber);

    if (updateRoomError) {
      throw new Error(`Failed to advance room turn: ${updateRoomError.message}`);
    }

    const responseBody: GenerateTurnResponse = {
      publicUrl,
      turnNumber,
      status: nextStatus,
    };

    return jsonResponse(responseBody as unknown as Record<string, unknown>, 200);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error('[generate-turn] error:', message);
    return jsonResponse({ error: message }, 500);
  }
});
