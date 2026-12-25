import * as THREE from 'three';

/**
 * Generates crisp, high-resolution procedural textures (SRGBColorSpace + maxAnisotropy)
 * so the miniature 3D companion and props stay razor-sharp on high-DPI Android displays.
 */
export class CompanionTextureLibrary {
  private textures: THREE.Texture[] = [];
  private maxAniso: number;

  constructor(renderer: THREE.WebGLRenderer) {
    this.maxAniso = Math.min(8, renderer.capabilities.getMaxAnisotropy?.() || 1);
  }

  private register(canvas: HTMLCanvasElement, isColor = true, repeat = false): THREE.CanvasTexture {
    const tex = new THREE.CanvasTexture(canvas);
    if (isColor) {
      tex.colorSpace = THREE.SRGBColorSpace;
    }
    tex.anisotropy = this.maxAniso;
    tex.generateMipmaps = true;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.magFilter = THREE.LinearFilter;
    if (repeat) {
      tex.wrapS = THREE.RepeatWrapping;
      tex.wrapT = THREE.RepeatWrapping;
    }
    tex.needsUpdate = true;
    this.textures.push(tex);
    return tex;
  }

  /** Crisp 256×256 figurine face texture (soft skin gradient, rosy cheeks, subtle eyebrows, smile) */
  createFaceTexture(skinHex: number): THREE.CanvasTexture {
    const c = document.createElement('canvas');
    c.width = 256;
    c.height = 256;
    const ctx = c.getContext('2d')!;
    const base = new THREE.Color(skinHex);
    const baseCss = `#${base.getHexString()}`;
    ctx.fillStyle = baseCss;
    ctx.fillRect(0, 0, 256, 256);

    // Subtle warm cheek shading (mapped onto front center UV)
    const addBlush = (x: number, y: number) => {
      const g = ctx.createRadialGradient(x, y, 2, x, y, 26);
      g.addColorStop(0, 'rgba(244, 114, 148, 0.42)');
      g.addColorStop(1, 'rgba(244, 114, 148, 0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.ellipse(x, y, 26, 15, 0, 0, Math.PI * 2);
      ctx.fill();
    };
    addBlush(96, 148);
    addBlush(160, 148);

    // Crisp eyebrows
    ctx.strokeStyle = '#2d1e2f';
    ctx.lineWidth = 4.5;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(86, 102);
    ctx.quadraticCurveTo(100, 94, 114, 101);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(142, 101);
    ctx.quadraticCurveTo(156, 94, 170, 102);
    ctx.stroke();

    // Cute warm smile
    ctx.strokeStyle = '#9f3a38';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.arc(128, 150, 18, 0.18 * Math.PI, 0.82 * Math.PI);
    ctx.stroke();

    return this.register(c, true, false);
  }

  /** Crisp 256×256 layered iris eye texture with bright studio catchlights */
  createEyeTexture(irisHex: number): THREE.CanvasTexture {
    const c = document.createElement('canvas');
    c.width = 256;
    c.height = 256;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, 256, 256);

    const iris = new THREE.Color(irisHex);
    const irisGrad = ctx.createRadialGradient(128, 128, 18, 128, 128, 92);
    irisGrad.addColorStop(0, '#0f172a');
    irisGrad.addColorStop(0.45, `#${iris.getHexString()}`);
    irisGrad.addColorStop(0.85, '#6366f1');
    irisGrad.addColorStop(1, '#1e1b4b');
    ctx.fillStyle = irisGrad;
    ctx.beginPath();
    ctx.arc(128, 128, 90, 0, Math.PI * 2);
    ctx.fill();

    // Lower luminous crescent
    ctx.fillStyle = 'rgba(165, 243, 252, 0.5)';
    ctx.beginPath();
    ctx.ellipse(128, 168, 44, 18, 0, 0, Math.PI * 2);
    ctx.fill();

    // Pupil
    ctx.fillStyle = '#09090b';
    ctx.beginPath();
    ctx.arc(128, 126, 42, 0, Math.PI * 2);
    ctx.fill();

    // Crisp dual specular catchlights
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(102, 96, 22, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(154, 146, 10, 0, Math.PI * 2);
    ctx.fill();

    return this.register(c, true, false);
  }

  /** Crisp soft micro-weave cloth texture for jacket & pants */
  createFabricTexture(hex: number): THREE.CanvasTexture {
    const c = document.createElement('canvas');
    c.width = 128;
    c.height = 128;
    const ctx = c.getContext('2d')!;
    const col = new THREE.Color(hex);
    ctx.fillStyle = `#${col.getHexString()}`;
    ctx.fillRect(0, 0, 128, 128);
    ctx.fillStyle = 'rgba(255,255,255,0.06)';
    for (let y = 0; y < 128; y += 8) {
      ctx.fillRect(0, y, 128, 2);
    }
    ctx.fillStyle = 'rgba(0,0,0,0.05)';
    for (let x = 0; x < 128; x += 8) {
      ctx.fillRect(x, 0, 2, 128);
    }
    return this.register(c, true, true);
  }

  /** Crisp English willow wood grain texture for cricket bat & cottage timber */
  createWoodTexture(baseHex = 0xd9a066): THREE.CanvasTexture {
    const c = document.createElement('canvas');
    c.width = 256;
    c.height = 256;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = `#${new THREE.Color(baseHex).getHexString()}`;
    ctx.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 40; i++) {
      const y = (i / 40) * 256;
      ctx.strokeStyle = i % 2 === 0 ? 'rgba(92, 52, 22, 0.16)' : 'rgba(255, 240, 210, 0.14)';
      ctx.lineWidth = 2 + (i % 3);
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.bezierCurveTo(85, y + Math.sin(i) * 8, 170, y - Math.cos(i) * 8, 256, y);
      ctx.stroke();
    }
    return this.register(c, true, true);
  }

  /** Crisp terracotta roof tile texture for the miniature cottage house */
  createRoofTileTexture(): THREE.CanvasTexture {
    const c = document.createElement('canvas');
    c.width = 256;
    c.height = 256;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = '#c2410c';
    ctx.fillRect(0, 0, 256, 256);
    for (let row = 0; row < 8; row++) {
      const y = row * 32;
      const offset = (row % 2) * 16;
      for (let col = -1; col < 9; col++) {
        const x = col * 32 + offset;
        ctx.fillStyle = row % 2 === 0 ? '#ea580c' : '#dc4c0f';
        ctx.beginPath();
        ctx.roundRect(x + 2, y + 2, 28, 26, 8);
        ctx.fill();
        ctx.strokeStyle = 'rgba(67, 20, 7, 0.35)';
        ctx.lineWidth = 2;
        ctx.stroke();
      }
    }
    return this.register(c, true, true);
  }

  /** Crisp leather cricket ball texture with raised white stitching seam */
  createCricketBallTexture(): THREE.CanvasTexture {
    const c = document.createElement('canvas');
    c.width = 256;
    c.height = 128;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = '#b91c1c';
    ctx.fillRect(0, 0, 256, 128);
    ctx.strokeStyle = '#f8fafc';
    ctx.lineWidth = 5;
    ctx.setLineDash([7, 5]);
    ctx.beginPath();
    ctx.moveTo(0, 62);
    ctx.lineTo(256, 62);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, 68);
    ctx.lineTo(256, 68);
    ctx.stroke();
    ctx.setLineDash([]);
    return this.register(c, true, false);
  }

  /** Crisp badminton racket string grid texture */
  createRacketStringTexture(): THREE.CanvasTexture {
    const c = document.createElement('canvas');
    c.width = 128;
    c.height = 128;
    const ctx = c.getContext('2d')!;
    ctx.clearRect(0, 0, 128, 128);
    ctx.strokeStyle = 'rgba(248, 250, 252, 0.92)';
    ctx.lineWidth = 3;
    for (let i = 16; i < 128; i += 14) {
      ctx.beginPath();
      ctx.moveTo(i, 0);
      ctx.lineTo(i, 128);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(0, i);
      ctx.lineTo(128, i);
      ctx.stroke();
    }
    return this.register(c, true, false);
  }

  /** Ultra-soft grounded contact shadow texture */
  createContactShadowTexture(): THREE.CanvasTexture {
    const c = document.createElement('canvas');
    c.width = 128;
    c.height = 128;
    const ctx = c.getContext('2d')!;
    const g = ctx.createRadialGradient(64, 64, 4, 64, 64, 60);
    g.addColorStop(0, 'rgba(15, 23, 42, 0.42)');
    g.addColorStop(0.5, 'rgba(15, 23, 42, 0.16)');
    g.addColorStop(1, 'rgba(15, 23, 42, 0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 128, 128);
    return this.register(c, true, false);
  }

  dispose(): void {
    this.textures.forEach((t) => t.dispose());
    this.textures = [];
  }
}
