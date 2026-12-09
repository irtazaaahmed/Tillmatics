import { NextResponse } from 'next/server';

interface SendReceiptPayload {
  provider: 'cloud-api' | 'webhook';
  phone: string;
  imageBase64: string;
  filename?: string;
  caption?: string;
  reference?: string;
  phoneNumberId?: string;
  accessToken?: string;
  webhookUrl?: string;
}

export async function POST(req: Request) {
  try {
    const body = (await req.json()) as SendReceiptPayload;
    const phone = (body.phone ?? '').replace(/[^\d]/g, '');
    if (!phone) {
      return NextResponse.json({ ok: false, error: 'Missing recipient phone number.' }, { status: 400 });
    }
    if (!body.imageBase64) {
      return NextResponse.json({ ok: false, error: 'Missing receipt image payload.' }, { status: 400 });
    }

    const base64Clean = body.imageBase64.replace(/^data:image\/\w+;base64,/, '');
    const buffer = Buffer.from(base64Clean, 'base64');
    const filename = body.filename || `receipt-${Date.now()}.png`;
    const caption = body.caption || '';

    if (body.provider === 'webhook') {
      const url = (body.webhookUrl ?? '').trim();
      if (!url) {
        return NextResponse.json({ ok: false, error: 'Webhook URL is not configured.' }, { status: 400 });
      }
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (body.accessToken?.trim()) {
        headers.Authorization = `Bearer ${body.accessToken.trim()}`;
      }
      const res = await fetch(url, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          phone,
          filename,
          mimeType: 'image/png',
          imageBase64: base64Clean,
          caption,
          reference: body.reference ?? null,
        }),
      });
      if (!res.ok) {
        const text = await res.text().catch(() => '');
        return NextResponse.json(
          { ok: false, error: `Webhook returned ${res.status}${text ? `: ${text.slice(0, 140)}` : ''}` },
          { status: 502 },
        );
      }
      return NextResponse.json({ ok: true, provider: 'webhook' });
    }

    // Default: Meta WhatsApp Cloud API (v21.0)
    const phoneNumberId = (body.phoneNumberId ?? '').trim();
    const accessToken = (body.accessToken ?? '').trim();
    if (!phoneNumberId || !accessToken) {
      return NextResponse.json(
        { ok: false, error: 'Configure Phone Number ID and Access Token in Marketing ▸ WhatsApp Orders.' },
        { status: 400 },
      );
    }

    // Step 1: Upload receipt PNG to Meta Media endpoint
    const formData = new FormData();
    formData.append('messaging_product', 'whatsapp');
    formData.append('type', 'image/png');
    formData.append('file', new Blob([buffer], { type: 'image/png' }), filename);

    const mediaRes = await fetch(`https://graph.facebook.com/v21.0/${encodeURIComponent(phoneNumberId)}/media`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${accessToken}` },
      body: formData,
    });
    const mediaJson = (await mediaRes.json().catch(() => ({}))) as {
      id?: string;
      error?: { message?: string };
    };
    if (!mediaRes.ok || !mediaJson.id) {
      return NextResponse.json(
        { ok: false, error: mediaJson.error?.message || `Media upload failed (${mediaRes.status})` },
        { status: 502 },
      );
    }

    // Step 2: Send image message silently to customer's WhatsApp number
    const msgRes = await fetch(`https://graph.facebook.com/v21.0/${encodeURIComponent(phoneNumberId)}/messages`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        to: phone,
        type: 'image',
        image: {
          id: mediaJson.id,
          ...(caption ? { caption } : {}),
        },
      }),
    });
    const msgJson = (await msgRes.json().catch(() => ({}))) as {
      messages?: { id?: string }[];
      error?: { message?: string };
    };
    if (!msgRes.ok) {
      return NextResponse.json(
        { ok: false, error: msgJson.error?.message || `WhatsApp message send failed (${msgRes.status})` },
        { status: 502 },
      );
    }

    return NextResponse.json({
      ok: true,
      provider: 'cloud-api',
      messageId: msgJson.messages?.[0]?.id ?? null,
    });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : 'Unexpected error sending WhatsApp receipt.' },
      { status: 500 },
    );
  }
}
