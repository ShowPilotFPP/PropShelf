import { useEffect, useRef } from 'react';
import type { ThemeKey } from '../../shared/types';
import { hexToRgb } from './preview';

/* ───────────────────────── holiday themes ───────────────────────── */
type Particles = 'snow' | 'embers' | 'sparks' | 'hearts' | 'stars';

export interface Theme {
  label: string;
  bulbs: string[];
  accent: string;
  second: string;          // supporting color for the title glow and ambience
  vars: Record<string, string>;
  backdrop: string;        // layered CSS background for the page
  particles: Particles;
}

export const THEMES: Record<ThemeKey, Theme> = {
  christmas: {
    bulbs: ['#FF3B4E', '#3DFF8C', '#FFD15C', '#4FD1FF'],
    label: 'Christmas — snowy pine',
    accent: '#FF3B4E',
    second: '#FFD15C',
    particles: 'snow',
    vars: {
      '--bg': '#061410', '--surface': '#0C1F18', '--surface-2': '#12291F', '--border': '#1D3A2D',
      '--border-strong': '#2C5141', '--inset': '#08180F', '--inset-border': '#173126',
      '--stage-center': '#10261D', '--stage-edge': '#061410',
    },
    backdrop: [
      'radial-gradient(1200px 520px at 18% -8%, rgba(255,209,92,0.16), transparent 60%)',
      'radial-gradient(900px 480px at 92% 0%, rgba(255,59,78,0.13), transparent 60%)',
      'radial-gradient(1400px 420px at 50% 112%, rgba(220,235,255,0.10), transparent 65%)',
      'linear-gradient(180deg, #082019 0%, #061410 45%, #050F0C 100%)',
    ].join(','),
  },
  halloween: {
    bulbs: ['#FF8A1F', '#B25CFF', '#7CFF4F'],
    label: 'Halloween — fog & embers',
    accent: '#FF8A1F',
    second: '#B25CFF',
    particles: 'embers',
    vars: {
      '--bg': '#0D0812', '--surface': '#170F1E', '--surface-2': '#1F1528', '--border': '#2D2040',
      '--border-strong': '#433158', '--inset': '#110A17', '--inset-border': '#251A33',
      '--stage-center': '#1E1328', '--stage-edge': '#0D0812',
    },
    backdrop: [
      'radial-gradient(260px 260px at 86% 9%, rgba(255,226,170,0.22), rgba(255,170,80,0.06) 55%, transparent 70%)',
      'radial-gradient(1100px 520px at 10% -10%, rgba(178,92,255,0.16), transparent 60%)',
      'radial-gradient(1400px 380px at 50% 108%, rgba(255,138,31,0.14), transparent 65%)',
      'linear-gradient(180deg, #140B1C 0%, #0D0812 50%, #09060D 100%)',
    ].join(','),
  },
  patriotic: {
    bulbs: ['#FF4D5E', '#F2F4F8', '#5C8DFF'],
    label: '4th of July — fireworks',
    accent: '#FF4D5E',
    second: '#5C8DFF',
    particles: 'sparks',
    vars: {
      '--bg': '#070C1C', '--surface': '#0E1630', '--surface-2': '#141E3C', '--border': '#22305A',
      '--border-strong': '#33467A', '--inset': '#091024', '--inset-border': '#1B2850',
      '--stage-center': '#121C3A', '--stage-edge': '#070C1C',
    },
    backdrop: [
      'radial-gradient(1000px 500px at 15% -10%, rgba(92,141,255,0.20), transparent 60%)',
      'radial-gradient(900px 460px at 90% -5%, rgba(255,77,94,0.14), transparent 60%)',
      'linear-gradient(180deg, #0A1228 0%, #070C1C 55%, #050915 100%)',
    ].join(','),
  },
  valentine: {
    bulbs: ['#FF5CA8', '#FFB3C7', '#F2F4F8'],
    label: "Valentine's — rose glow",
    accent: '#FF5CA8',
    second: '#FFB3C7',
    particles: 'hearts',
    vars: {
      '--bg': '#150812', '--surface': '#210E1C', '--surface-2': '#2A1324', '--border': '#3D1D35',
      '--border-strong': '#5A2A4E', '--inset': '#190A15', '--inset-border': '#33172C',
      '--stage-center': '#2A1225', '--stage-edge': '#150812',
    },
    backdrop: [
      'radial-gradient(1100px 520px at 20% -10%, rgba(255,92,168,0.20), transparent 60%)',
      'radial-gradient(800px 420px at 90% 0%, rgba(255,179,199,0.10), transparent 60%)',
      'linear-gradient(180deg, #1C0A17 0%, #150812 55%, #10060E 100%)',
    ].join(','),
  },
  night: {
    bulbs: ['#5CFFB1', '#4FD1FF'],
    label: 'Plain night',
    accent: '#5CFFB1',
    second: '#4FD1FF',
    particles: 'stars',
    vars: {
      '--bg': '#0B0D12', '--surface': '#141821', '--surface-2': '#1A1F2B', '--border': '#232937',
      '--border-strong': '#3A4152', '--inset': '#0F1218', '--inset-border': '#1E2330',
      '--stage-center': '#161B26', '--stage-edge': '#0B0D12',
    },
    backdrop: 'radial-gradient(1000px 500px at 50% -10%, rgba(79,209,255,0.10), transparent 60%), #0B0D12',
  },
};

/** Fixed, full-page ambient layer: snow, embers, fireworks sparks, hearts or stars. */
export function Ambience({ kind, accent, second }: { kind: Particles; accent: string; second: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const [ar, ag, ab] = hexToRgb(accent);
    const [sr, sg, sb] = hexToRgb(second);
    type P = { x: number; y: number; r: number; vx: number; vy: number; a: number; life: number; c: number };
    let parts: P[] = [];
    let raf = 0, last = performance.now(), w = 0, h = 0, burstT = 0;
    const rand = (a: number, b: number) => a + Math.random() * (b - a);

    const resize = () => {
      const dpr = window.devicePixelRatio || 1;
      w = window.innerWidth; h = window.innerHeight;
      canvas.width = w * dpr; canvas.height = h * dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    const spawn = (initial: boolean): P => {
      switch (kind) {
        case 'snow': return { x: rand(0, w), y: initial ? rand(0, h) : -10, r: rand(0.8, 2.6), vx: rand(-8, 8), vy: rand(14, 42), a: rand(0.35, 0.9), life: 1, c: 0 };
        case 'embers': return { x: rand(0, w), y: initial ? rand(0, h) : h + 10, r: rand(0.8, 2.2), vx: rand(-6, 6), vy: -rand(12, 36), a: rand(0.4, 0.95), life: 1, c: Math.random() < 0.2 ? 1 : 0 };
        case 'hearts': return { x: rand(0, w), y: initial ? rand(0, h) : h + 10, r: rand(3, 6), vx: rand(-5, 5), vy: -rand(8, 20), a: rand(0.12, 0.35), life: 1, c: Math.random() < 0.5 ? 1 : 0 };
        case 'stars': return { x: rand(0, w), y: rand(0, h * 0.7), r: rand(0.5, 1.5), vx: 0, vy: 0, a: rand(0.2, 0.8), life: rand(0, 6.28), c: 0 };
        default: return { x: 0, y: 0, r: 0, vx: 0, vy: 0, a: 0, life: 0, c: 0 };
      }
    };
    const count = () => Math.round((w * h) / (kind === 'snow' ? 9000 : kind === 'stars' ? 12000 : kind === 'hearts' ? 45000 : kind === 'embers' ? 22000 : 1));
    const init = () => { resize(); parts = kind === 'sparks' ? [] : Array.from({ length: count() }, () => spawn(true)); };

    const heart = (x: number, y: number, s: number) => {
      ctx.beginPath();
      ctx.moveTo(x, y + s * 0.3);
      ctx.bezierCurveTo(x, y, x - s, y, x - s, y + s * 0.35);
      ctx.bezierCurveTo(x - s, y + s * 0.8, x, y + s * 1.05, x, y + s * 1.3);
      ctx.bezierCurveTo(x, y + s * 1.05, x + s, y + s * 0.8, x + s, y + s * 0.35);
      ctx.bezierCurveTo(x + s, y, x, y, x, y + s * 0.3);
      ctx.fill();
    };

    const frame = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000); last = now;
      ctx.clearRect(0, 0, w, h);
      if (kind === 'sparks') {
        burstT -= dt;
        if (burstT <= 0) {
          burstT = rand(0.9, 2.2);
          const cx = rand(w * 0.1, w * 0.9), cy = rand(h * 0.08, h * 0.4), c = Math.floor(rand(0, 3));
          for (let i = 0; i < 46; i++) { const ang = (i / 46) * Math.PI * 2, sp = rand(40, 110); parts.push({ x: cx, y: cy, r: 1.4, vx: Math.cos(ang) * sp, vy: Math.sin(ang) * sp, a: 0.9, life: 1, c }); }
        }
      }
      for (let i = parts.length - 1; i >= 0; i--) {
        const p = parts[i];
        if (kind === 'stars') {
          p.life += dt * 1.5;
          ctx.fillStyle = `rgba(220,235,255,${p.a * (0.5 + 0.5 * Math.sin(p.life))})`;
          ctx.fillRect(p.x, p.y, p.r, p.r);
          continue;
        }
        p.x += p.vx * dt; p.y += p.vy * dt;
        if (kind === 'snow') p.x += Math.sin(now / 1200 + p.r * 10) * 0.3;
        if (kind === 'embers') { p.x += Math.sin(now / 700 + p.r * 20) * 0.4; p.a -= dt * 0.04; }
        if (kind === 'sparks') { p.vy += 40 * dt; p.vx *= 0.985; p.vy *= 0.985; p.life -= dt * 0.55; p.a = Math.max(0, p.life * 0.9); }
        const dead = p.y > h + 20 || p.y < -20 || p.a <= 0.02;
        if (dead) { if (kind === 'sparks') parts.splice(i, 1); else parts[i] = spawn(false); continue; }
        if (kind === 'snow') {
          ctx.fillStyle = `rgba(235,244,255,${p.a})`;
          ctx.beginPath(); ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2); ctx.fill();
        } else if (kind === 'embers') {
          const [r, g, b] = p.c ? [sr, sg, sb] : [ar, ag, ab];
          ctx.fillStyle = `rgba(${r},${g},${b},${p.a * 0.25})`;
          ctx.beginPath(); ctx.arc(p.x, p.y, p.r * 3, 0, Math.PI * 2); ctx.fill();
          ctx.fillStyle = `rgba(${Math.min(255, r + 60)},${Math.min(255, g + 60)},${Math.min(255, b + 40)},${p.a})`;
          ctx.beginPath(); ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2); ctx.fill();
        } else if (kind === 'hearts') {
          const [r, g, b] = p.c ? [sr, sg, sb] : [ar, ag, ab];
          ctx.fillStyle = `rgba(${r},${g},${b},${p.a})`;
          heart(p.x, p.y, p.r);
        } else {
          const [r, g, b] = p.c === 0 ? [ar, ag, ab] : p.c === 1 ? [240, 244, 255] : [sr, sg, sb];
          ctx.fillStyle = `rgba(${r},${g},${b},${p.a})`;
          ctx.beginPath(); ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2); ctx.fill();
        }
      }
      if (!reduce) raf = requestAnimationFrame(frame);
    };
    init();
    window.addEventListener('resize', init);
    raf = requestAnimationFrame(frame);
    return () => { cancelAnimationFrame(raf); window.removeEventListener('resize', init); };
  }, [kind, accent, second]);
  return <canvas ref={ref} className="pointer-events-none fixed inset-0 z-0 w-full h-full" aria-hidden="true" />;
}

/** Draped string of bulbs across the top of the page — the theme's signature. */
export function LightString({ colors }: { colors: string[] }) {
  const count = 28;
  return (
    <div className="pointer-events-none absolute inset-x-0 top-0 z-0 h-16 overflow-hidden" aria-hidden="true">
      <svg className="absolute inset-0 w-full h-full" viewBox="0 0 1000 64" preserveAspectRatio="none">
        <path d={Array.from({ length: 7 }, (_, i) => `M${i * 1000 / 7},6 Q${i * 1000 / 7 + 500 / 7},34 ${(i + 1) * 1000 / 7},6`).join(' ')} fill="none" stroke="rgba(255,255,255,0.14)" strokeWidth="1.2" vectorEffect="non-scaling-stroke" />
      </svg>
      {Array.from({ length: count }, (_, i) => {
        const seg = 1 / 7, u = (i + 0.5) / count, local = (u % seg) / seg;
        const sag = 7 + 56 * local * (1 - local);
        const c = colors[i % colors.length];
        return (
          <span key={i} className="lsl-bulb absolute w-2 h-3 rounded-full" style={{ left: `calc(${u * 100}% - 4px)`, top: `${(sag / 64) * 100}%`, background: c, boxShadow: `0 0 10px 2px ${c}`, animationDelay: `${(i * 0.37) % 2.4}s` }} />
        );
      })}
    </div>
  );
}

