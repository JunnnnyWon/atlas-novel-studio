"use client";

import { useEffect, useRef } from "react";

const INK = "#0e1417";
const DOT = "rgba(88, 179, 165, 0.42)";

type Particle = { x: number; y: number; vx: number; vy: number; size: number };

function particleCount(width: number, height: number) {
  return Math.max(18, Math.min(64, Math.round((width * height) / 22000)));
}

function linkDistance(width: number, height: number) {
  return Math.min(132, Math.max(64, Math.min(width, height) * 0.16));
}

export function ParticleField() {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

    const ctx = canvas.getContext("2d", { alpha: false });
    if (!ctx) return;

    const particles: Particle[] = [];
    let width = 0;
    let height = 0;
    let link = 96;
    let running = true;
    let frame = 0;

    const spawn = (count: number, w: number, h: number) => {
      for (let i = 0; i < count; i += 1) {
        particles.push({
          x: Math.random() * w,
          y: Math.random() * h,
          vx: (Math.random() - 0.5) * 0.32,
          vy: (Math.random() - 0.5) * 0.32,
          size: Math.random() * 1.5 + 0.55,
        });
      }
    };

    const fit = () => {
      const host = canvas.parentElement;
      const nextW = Math.max(1, Math.round(host?.clientWidth || window.innerWidth));
      const nextH = Math.max(1, Math.round(host?.clientHeight || window.innerHeight));
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const resized = nextW !== width || nextH !== height;

      width = nextW;
      height = nextH;
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.imageSmoothingEnabled = true;

      if (!resized && particles.length) return;

      for (const particle of particles) {
        particle.x = Math.min(width - 1, Math.max(0, particle.x));
        particle.y = Math.min(height - 1, Math.max(0, particle.y));
      }

      const nextCount = particleCount(width, height);
      if (particles.length === 0) spawn(nextCount, width, height);
      else if (nextCount > particles.length) spawn(nextCount - particles.length, width, height);
      else particles.length = nextCount;
      link = linkDistance(width, height);
    };

    const animate = () => {
      if (!running) return;
      ctx.fillStyle = INK;
      ctx.fillRect(0, 0, width, height);

      for (const particle of particles) {
        particle.x += particle.vx;
        particle.y += particle.vy;
        if (particle.x <= 0 || particle.x >= width) {
          particle.vx *= -1;
          particle.x = Math.min(width, Math.max(0, particle.x));
        }
        if (particle.y <= 0 || particle.y >= height) {
          particle.vy *= -1;
          particle.y = Math.min(height, Math.max(0, particle.y));
        }
      }

      ctx.lineWidth = 1;
      for (let i = 0; i < particles.length; i += 1) {
        const a = particles[i];
        for (let j = i + 1; j < particles.length; j += 1) {
          const b = particles[j];
          const dx = a.x - b.x;
          const dy = a.y - b.y;
          const dist = Math.hypot(dx, dy);
          if (dist >= link) continue;
          ctx.strokeStyle = `rgba(88, 179, 165, ${0.16 * (1 - dist / link)})`;
          ctx.beginPath();
          ctx.moveTo(a.x, a.y);
          ctx.lineTo(b.x, b.y);
          ctx.stroke();
        }
      }

      ctx.fillStyle = DOT;
      for (const particle of particles) {
        ctx.beginPath();
        ctx.arc(particle.x, particle.y, particle.size, 0, Math.PI * 2);
        ctx.fill();
      }

      frame = requestAnimationFrame(animate);
    };

    fit();
    const observer = new ResizeObserver(fit);
    if (canvas.parentElement) observer.observe(canvas.parentElement);
    window.addEventListener("resize", fit);
    animate();

    return () => {
      running = false;
      cancelAnimationFrame(frame);
      observer.disconnect();
      window.removeEventListener("resize", fit);
    };
  }, []);

  return <canvas ref={canvasRef} className="hero-particles" aria-hidden="true" />;
}
