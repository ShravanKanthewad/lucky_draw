import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { Copy, Download, ExternalLink, Image as ImageIcon, MessageCircle, Printer, QrCode } from 'lucide-react';
import { publicRegisterUrl, supabase } from '../../lib/supabase';
import { Alert, Button, Card, CardHeader, PageHeader, useToast } from '../../components/ui';

const GREEN = '#14532d';
const GOLD = '#eab308';

function download(dataUrl: string, filename: string) {
  const a = document.createElement('a');
  a.href = dataUrl;
  a.download = filename;
  a.click();
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = src;
  });
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

/** Draws an A4-proportioned bilingual poster (1240×1754 px ≈ 150 dpi). */
async function drawPoster(qrDataUrl: string, url: string, prize: string | null): Promise<string> {
  await Promise.all([
    document.fonts.load('800 60px Inter'),
    document.fonts.load('700 40px "Noto Sans Devanagari"'),
  ]).catch(() => {});
  const W = 1240;
  const H = 1754;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const ctx = c.getContext('2d')!;
  const sans = 'Inter, "Noto Sans Devanagari", sans-serif';
  const hindi = '"Noto Sans Devanagari", Inter, sans-serif';

  // Background
  const g = ctx.createLinearGradient(0, 0, W, H);
  g.addColorStop(0, '#052e16');
  g.addColorStop(0.5, GREEN);
  g.addColorStop(1, '#166534');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = 'rgba(234,179,8,0.08)';
  ctx.beginPath();
  ctx.arc(W - 80, 160, 360, 0, Math.PI * 2);
  ctx.fill();

  ctx.textAlign = 'center';
  ctx.fillStyle = GOLD;
  ctx.font = `800 40px ${sans}`;
  ctx.fillText('SHRAVAN PETROL PUMP', W / 2, 150);
  ctx.fillStyle = '#ffffff';
  ctx.font = `900 120px ${sans}`;
  ctx.fillText('LUCKY DRAW', W / 2, 280);
  ctx.fillStyle = '#fef9c3';
  ctx.font = `700 56px ${hindi}`;
  ctx.fillText('श्रवण पेट्रोल पंप लकी ड्रॉ', W / 2, 370);

  if (prize) {
    ctx.fillStyle = 'rgba(255,255,255,0.12)';
    roundRect(ctx, 140, 410, W - 280, 80, 40);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.font = `600 38px ${sans}`;
    const text = `🎁  Win: ${prize}`;
    ctx.fillText(text.length > 48 ? text.slice(0, 47) + '…' : text, W / 2, 463);
  }

  // QR card
  const cardY = 540;
  const cardSize = 700;
  ctx.fillStyle = '#ffffff';
  ctx.shadowColor = 'rgba(0,0,0,0.35)';
  ctx.shadowBlur = 40;
  roundRect(ctx, (W - cardSize) / 2, cardY, cardSize, cardSize + 110, 40);
  ctx.fill();
  ctx.shadowBlur = 0;
  const qr = await loadImage(qrDataUrl);
  ctx.drawImage(qr, (W - 600) / 2, cardY + 40, 600, 600);
  ctx.fillStyle = GREEN;
  ctx.font = `800 46px ${sans}`;
  ctx.fillText('SCAN HERE TO REGISTER', W / 2, cardY + 710);
  ctx.font = `700 40px ${hindi}`;
  ctx.fillStyle = '#374151';
  ctx.fillText('रजिस्टर करने के लिए स्कैन करें', W / 2, cardY + 770);

  // Steps
  const steps: [string, string][] = [
    ['1. Scan the QR code with your phone camera', 'अपने फ़ोन के कैमरे से QR कोड स्कैन करें'],
    ['2. Enter your name & mobile, choose Petrol / Diesel', 'नाम व मोबाइल लिखें, पेट्रोल / डीज़ल चुनें'],
    ['3. Get your entry number instantly — every visit counts!', 'तुरंत एंट्री नंबर पाएँ — हर बार नई एंट्री!'],
  ];
  let y = 1440;
  ctx.textAlign = 'left';
  for (const [en, hi] of steps) {
    ctx.fillStyle = '#ffffff';
    ctx.font = `700 34px ${sans}`;
    ctx.fillText(en, 130, y);
    ctx.fillStyle = 'rgba(255,255,255,0.75)';
    ctx.font = `500 30px ${hindi}`;
    ctx.fillText(hi, 160, y + 42);
    y += 100;
  }

  ctx.textAlign = 'center';
  ctx.fillStyle = GOLD;
  ctx.fillRect(0, H - 110, W, 110);
  ctx.fillStyle = '#111827';
  ctx.font = `700 30px ${sans}`;
  ctx.fillText('No smartphone? Ask our staff to register you.', W / 2, H - 64);
  ctx.font = `600 26px ${hindi}`;
  ctx.fillText(`स्मार्टफ़ोन नहीं है? हमारे कर्मचारी से रजिस्टर कराएँ।  ·  ${url.replace(/^https?:\/\//, '')}`, W / 2, H - 24);
  return c.toDataURL('image/png');
}

export default function QrPage() {
  const toast = useToast();
  const url = publicRegisterUrl();
  const [qr, setQr] = useState('');
  const [poster, setPoster] = useState('');

  useEffect(() => {
    (async () => {
      const q = await QRCode.toDataURL(url, { errorCorrectionLevel: 'H', margin: 2, width: 1024, color: { dark: GREEN, light: '#ffffff' } });
      setQr(q);
      const { data } = await supabase.from('admin_settings').select('prize_description').eq('id', true).single();
      setPoster(await drawPoster(q, url, data?.prize_description ?? null));
    })();
  }, [url]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      toast('success', 'Registration link copied');
    } catch {
      toast('error', 'Could not copy — select the link and copy it manually');
    }
  };

  const whatsapp = () => {
    const text = `🎉 Shravan Petrol Pump Lucky Draw!\nRegister every time you fuel up and win exciting prizes.\nश्रवण पेट्रोल पंप लकी ड्रॉ — हर बार रजिस्टर करें और इनाम जीतें!\n\n👉 ${url}`;
    window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, '_blank', 'noopener');
  };

  const isLocal = /localhost|127\.0\.0\.1/.test(url);

  return (
    <>
      <PageHeader title="QR Code & Share" subtitle="The QR code always points to the public registration page — not to this dashboard." />
      {isLocal && (
        <div className="mb-4">
          <Alert tone="warning">This QR points to a local address ({url}). Set VITE_PUBLIC_SITE_URL to your live website address before printing.</Alert>
        </div>
      )}
      <div className="grid gap-6 lg:grid-cols-5">
        <div className="space-y-6 lg:col-span-2">
          <Card>
            <CardHeader title="Registration QR code" icon={<QrCode className="size-5" />} />
            <div className="p-5">
              <div className="mx-auto aspect-square max-w-xs rounded-2xl bg-white p-3 ring-1 ring-slate-200">
                {qr ? <img src={qr} alt="QR code for registration page" className="size-full" /> : <div className="skeleton size-full" />}
              </div>
              <Button className="mt-4 w-full" icon={<Download className="size-4" />} disabled={!qr} onClick={() => download(qr, 'shravan-lucky-draw-qr.png')}>
                Download QR (PNG)
              </Button>
            </div>
          </Card>
          <Card>
            <CardHeader title="Share link" />
            <div className="space-y-3 p-5">
              <div className="flex items-center gap-2 rounded-xl bg-slate-50 p-3 font-mono text-sm">
                <span className="flex-1 break-all">{url}</span>
              </div>
              <div className="grid grid-cols-3 gap-2">
                <Button variant="secondary" icon={<Copy className="size-4" />} onClick={copy}>Copy</Button>
                <Button className="bg-[#25D366] hover:bg-[#1ebe5b]" icon={<MessageCircle className="size-4" />} onClick={whatsapp}>WhatsApp</Button>
                <a href={url} target="_blank" rel="noreferrer"><Button variant="secondary" className="w-full" icon={<ExternalLink className="size-4" />}>Open</Button></a>
              </div>
            </div>
          </Card>
        </div>

        <Card className="lg:col-span-3">
          <CardHeader
            title="Printable poster"
            subtitle="A4 — bilingual English / Hindi"
            icon={<ImageIcon className="size-5" />}
            action={
              <div className="flex gap-2">
                <Button size="sm" variant="secondary" icon={<Download className="size-4" />} disabled={!poster} onClick={() => download(poster, 'shravan-lucky-draw-poster.png')}>PNG</Button>
                <Button size="sm" icon={<Printer className="size-4" />} disabled={!poster} onClick={() => window.print()}>Print</Button>
              </div>
            }
          />
          <div className="p-5">
            <div id="print-poster" className="mx-auto max-w-md overflow-hidden rounded-xl shadow-lg ring-1 ring-slate-200">
              {poster ? <img src={poster} alt="Lucky draw poster" className="w-full" /> : <div className="skeleton aspect-[1240/1754] w-full" />}
            </div>
          </div>
        </Card>
      </div>
    </>
  );
}
