import * as THREE from 'three';

/**
 * Shared lightweight PBR material & procedural texture cache for miniature 3D characters.
 * Ensures realistic roughness/metalness contrast between matte skin/cloth and glossy/metallic accents
 * while keeping GPU memory minimal on Android.
 */
export class CharacterMaterialLibrary {
  private cache = new Map<string, THREE.Material>();
  private textures: THREE.Texture[] = [];
  private shadowTex: THREE.CanvasTexture | null = null;

  getStandard(
    color: number,
    roughness: number,
    metalness = 0,
    extra?: { emissive?: number; emissiveIntensity?: number; transparent?: boolean; opacity?: number; side?: THREE.Side }
  ): THREE.MeshStandardMaterial {
    const key = `std:${color}:${roughness}:${metalness}:${extra?.emissive ?? 0}:${extra?.emissiveIntensity ?? 0}:${extra?.opacity ?? 1}:${extra?.side ?? 0}`;
    const existing = this.cache.get(key) as THREE.MeshStandardMaterial | undefined;
    if (existing) return existing;

    const mat = new THREE.MeshStandardMaterial({
      color,
      roughness,
      metalness,
      emissive: extra?.emissive !== undefined ? new THREE.Color(extra.emissive) : undefined,
      emissiveIntensity: extra?.emissiveIntensity ?? 0,
      transparent: extra?.transparent ?? false,
      opacity: extra?.opacity ?? 1,
      side: extra?.side ?? THREE.FrontSide
    });
    this.cache.set(key, mat);
    return mat;
  }

  getContactShadowTexture(): THREE.CanvasTexture {
    if (this.shadowTex) return this.shadowTex;
    const canvas = document.createElement('canvas');
    canvas.width = 64;
    canvas.height = 64;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      const grad = ctx.createRadialGradient(32, 32, 2, 32, 32, 30);
      grad.addColorStop(0, 'rgba(30, 27, 75, 0.34)');
      grad.addColorStop(0.55, 'rgba(30, 27, 75, 0.14)');
      grad.addColorStop(1, 'rgba(30, 27, 75, 0)');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, 64, 64);
    }
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    this.shadowTex = tex;
    this.textures.push(tex);
    return tex;
  }

  getContactShadowMaterial(opacity = 0.72): THREE.MeshBasicMaterial {
    const key = `shadow:${opacity}`;
    const existing = this.cache.get(key) as THREE.MeshBasicMaterial | undefined;
    if (existing) return existing;
    const mat = new THREE.MeshBasicMaterial({
      map: this.getContactShadowTexture(),
      transparent: true,
      opacity,
      depthWrite: false
    });
    this.cache.set(key, mat);
    return mat;
  }

  createPondTexture(): THREE.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = 128;
    canvas.height = 64;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      const grad = ctx.createRadialGradient(64, 32, 6, 64, 32, 60);
      grad.addColorStop(0, '#7dd3fc');
      grad.addColorStop(0.55, '#38bdf8');
      grad.addColorStop(1, '#0284c7');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, 128, 64);
      ctx.strokeStyle = 'rgba(255,255,255,0.45)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.ellipse(54, 28, 18, 7, 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.beginPath();
      ctx.ellipse(82, 38, 11, 4, 0, 0, Math.PI * 2);
      ctx.stroke();
    }
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    this.textures.push(tex);
    return tex;
  }

  dispose(): void {
    this.cache.forEach((mat) => mat.dispose());
    this.cache.clear();
    this.textures.forEach((tex) => tex.dispose());
    this.textures = [];
    this.shadowTex = null;
  }
}
