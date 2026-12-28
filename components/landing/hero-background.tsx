"use client";

import { useEffect, useRef } from "react";
import {
  cappedPixelRatio,
  particleCountForWidth,
  threadCountForWidth,
} from "./hero-background-config";

/**
 * Premium animated hero background: luminous violet/mint threads weaving
 * across a dark field (Three.js), with a soft particle dust layer.
 *
 * - Three.js is dynamically imported inside the effect, so it is
 *   code-split to the landing page and never blocks first paint.
 * - The CSS gradients underneath remain the fallback: if WebGL is
 *   unavailable or the user prefers reduced motion, the hero still
 *   looks intentional (static frame / gradient only).
 * - Rendering pauses off-screen and when the tab is hidden; DPR is
 *   capped; counts shrink on small screens; everything is disposed
 *   on unmount.
 */
export function HeroBackground() {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const parent = canvas.parentElement;
    if (!parent) return;

    let disposed = false;
    let cleanup: (() => void) | null = null;

    (async () => {
      let THREE: typeof import("three");
      try {
        // Named destructure keeps the lazy chunk tree-shaken.
        const {
          AdditiveBlending,
          BufferAttribute,
          BufferGeometry,
          Color,
          FogExp2,
          Group,
          Line,
          LineBasicMaterial,
          PerspectiveCamera,
          Points,
          PointsMaterial,
          Scene,
          WebGLRenderer,
        } = await import("three");
        THREE = {
          AdditiveBlending,
          BufferAttribute,
          BufferGeometry,
          Color,
          FogExp2,
          Group,
          Line,
          LineBasicMaterial,
          PerspectiveCamera,
          Points,
          PointsMaterial,
          Scene,
          WebGLRenderer,
        } as typeof import("three");
      } catch {
        return; // CSS gradient fallback stays.
      }
      if (disposed) return;

      let renderer: import("three").WebGLRenderer;
      try {
        renderer = new THREE.WebGLRenderer({
          canvas,
          alpha: true,
          antialias: true,
          powerPreference: "low-power",
        });
      } catch {
        return; // WebGL unavailable — gradient fallback.
      }

      const reducedMotion = window.matchMedia(
        "(prefers-reduced-motion: reduce)",
      ).matches;

      const scene = new THREE.Scene();
      scene.fog = new THREE.FogExp2(0x090b10, 0.028);
      const camera = new THREE.PerspectiveCamera(55, 1, 0.1, 80);
      camera.position.set(0, 0, 19);

      const violet = new THREE.Color(0x8b7cff);
      const mint = new THREE.Color(0x42d6b0);
      const width = parent.clientWidth || window.innerWidth;

      // --- Woven threads -------------------------------------------------
      const threadCount = threadCountForWidth(width);
      const pointsPerThread = 150;
      const threadGroup = new THREE.Group();
      interface Thread {
        line: import("three").Line;
        baseY: number;
        depth: number;
        phase: number;
        speed: number;
        amplitude: number;
      }
      const threads: Thread[] = [];

      for (let i = 0; i < threadCount; i++) {
        const t = threadCount === 1 ? 0.5 : i / (threadCount - 1);
        const baseY = -6.5 + t * 13 + (Math.random() - 0.5) * 0.7;
        const depth = -6 + Math.random() * 7;
        const color = violet.clone().lerp(mint, t);
        const positions = new Float32Array(pointsPerThread * 3);
        const colors = new Float32Array(pointsPerThread * 3);
        for (let p = 0; p < pointsPerThread; p++) {
          const u = p / (pointsPerThread - 1);
          // Fade thread ends into the dark (additive blending).
          const fade = Math.sin(u * Math.PI) ** 1.6;
          const c = color.clone().multiplyScalar(fade * 0.85);
          colors[p * 3] = c.r;
          colors[p * 3 + 1] = c.g;
          colors[p * 3 + 2] = c.b;
        }
        const geometry = new THREE.BufferGeometry();
        geometry.setAttribute(
          "position",
          new THREE.BufferAttribute(positions, 3),
        );
        geometry.setAttribute("color", new THREE.BufferAttribute(colors, 3));
        const material = new THREE.LineBasicMaterial({
          vertexColors: true,
          transparent: true,
          opacity: 0.5,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        });
        const line = new THREE.Line(geometry, material);
        threadGroup.add(line);
        threads.push({
          line,
          baseY,
          depth,
          phase: Math.random() * Math.PI * 2,
          speed: 0.25 + Math.random() * 0.35,
          amplitude: 0.55 + Math.random() * 0.9,
        });
      }
      scene.add(threadGroup);

      // --- Particle dust ---------------------------------------------------
      const particleCount = particleCountForWidth(width);
      const particlePositions = new Float32Array(particleCount * 3);
      const particleColors = new Float32Array(particleCount * 3);
      for (let i = 0; i < particleCount; i++) {
        particlePositions[i * 3] = (Math.random() - 0.5) * 34;
        particlePositions[i * 3 + 1] = (Math.random() - 0.5) * 16;
        particlePositions[i * 3 + 2] = -8 + Math.random() * 9;
        const c = violet
          .clone()
          .lerp(mint, Math.random())
          .multiplyScalar(0.35 + Math.random() * 0.6);
        particleColors[i * 3] = c.r;
        particleColors[i * 3 + 1] = c.g;
        particleColors[i * 3 + 2] = c.b;
      }
      const particleGeometry = new THREE.BufferGeometry();
      particleGeometry.setAttribute(
        "position",
        new THREE.BufferAttribute(particlePositions, 3),
      );
      particleGeometry.setAttribute(
        "color",
        new THREE.BufferAttribute(particleColors, 3),
      );
      const particleMaterial = new THREE.PointsMaterial({
        size: 0.055,
        vertexColors: true,
        transparent: true,
        opacity: 0.75,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        sizeAttenuation: true,
      });
      const particles = new THREE.Points(particleGeometry, particleMaterial);
      scene.add(particles);

      // --- Sizing ------------------------------------------------------------
      function resize() {
        const w = parent!.clientWidth;
        const h = parent!.clientHeight;
        if (w === 0 || h === 0) return;
        renderer.setPixelRatio(cappedPixelRatio(window.devicePixelRatio));
        renderer.setSize(w, h, false);
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
      }
      resize();
      const resizeObserver = new ResizeObserver(resize);
      resizeObserver.observe(parent);

      // --- Motion --------------------------------------------------------------
      let targetX = 0;
      let targetY = 0;
      function onPointerMove(e: PointerEvent) {
        targetX = (e.clientX / window.innerWidth - 0.5) * 2;
        targetY = (e.clientY / window.innerHeight - 0.5) * 2;
      }
      if (!reducedMotion) {
        window.addEventListener("pointermove", onPointerMove, {
          passive: true,
        });
      }

      function updateThreads(time: number) {
        for (const thread of threads) {
          const attr = thread.line.geometry.getAttribute(
            "position",
          ) as import("three").BufferAttribute;
          const arr = attr.array as Float32Array;
          for (let p = 0; p < pointsPerThread; p++) {
            const u = p / (pointsPerThread - 1);
            const x = -17 + u * 34;
            const weave =
              Math.sin(u * 9 + thread.phase + time * thread.speed) *
                thread.amplitude +
              Math.sin(u * 3.2 - time * thread.speed * 0.6 + thread.phase) *
                thread.amplitude *
                0.7;
            arr[p * 3] = x;
            arr[p * 3 + 1] = thread.baseY + weave;
            arr[p * 3 + 2] =
              thread.depth +
              Math.cos(u * 7 + thread.phase + time * thread.speed * 0.8) *
                0.9;
          }
          attr.needsUpdate = true;
        }
      }

      let raf = 0;
      let running = false;
      let visible = true;
      const start = performance.now();

      function frame(now: number) {
        if (!running) return;
        const time = (now - start) / 1000;
        updateThreads(time);
        particles.rotation.z = time * 0.008;
        particles.position.y = Math.sin(time * 0.12) * 0.25;
        // Gentle lerped mouse parallax.
        camera.position.x += (targetX * 1.1 - camera.position.x) * 0.03;
        camera.position.y += (-targetY * 0.7 - camera.position.y) * 0.03;
        camera.lookAt(0, 0, 0);
        // Scroll fade: threads dissolve as the hero leaves.
        const fade = Math.max(
          0,
          1 - window.scrollY / Math.max(parent!.clientHeight, 1),
        );
        canvas!.style.opacity = String(0.25 + fade * 0.75);
        renderer.render(scene, camera);
        raf = requestAnimationFrame(frame);
      }

      function setRunning(next: boolean) {
        if (next === running || reducedMotion) return;
        running = next;
        if (running) {
          raf = requestAnimationFrame(frame);
        } else {
          cancelAnimationFrame(raf);
        }
      }

      const intersection = new IntersectionObserver(
        ([entry]) => {
          visible = entry.isIntersecting;
          setRunning(visible && !document.hidden);
        },
        { threshold: 0.02 },
      );
      intersection.observe(parent);

      function onVisibility() {
        setRunning(visible && !document.hidden);
      }
      document.addEventListener("visibilitychange", onVisibility);

      if (reducedMotion) {
        // One elegant static frame, no animation loop.
        updateThreads(2.4);
        camera.lookAt(0, 0, 0);
        renderer.render(scene, camera);
      } else {
        setRunning(true);
      }

      // Fade the canvas in once the first frame is ready.
      canvas.style.transition = "opacity 1200ms ease-out";
      requestAnimationFrame(() => {
        if (!disposed) canvas.style.opacity = "1";
      });

      cleanup = () => {
        running = false;
        cancelAnimationFrame(raf);
        intersection.disconnect();
        resizeObserver.disconnect();
        document.removeEventListener("visibilitychange", onVisibility);
        window.removeEventListener("pointermove", onPointerMove);
        for (const thread of threads) {
          thread.line.geometry.dispose();
          (thread.line.material as import("three").Material).dispose();
        }
        particleGeometry.dispose();
        particleMaterial.dispose();
        renderer.dispose();
      };
      if (disposed) cleanup();
    })();

    return () => {
      disposed = true;
      cleanup?.();
    };
  }, []);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 h-full w-full opacity-0"
    />
  );
}
