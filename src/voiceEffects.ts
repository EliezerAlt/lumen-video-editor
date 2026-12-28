import type { VoiceEffectId } from './types';

export interface VoiceEffectPreset {
  id: VoiceEffectId;
  name: string;
  description: string;
}

/** Catálogo de efectos de voz (mismo orden y nombres que `VoiceEffect` en Rust). */
export const VOICE_EFFECTS: VoiceEffectPreset[] = [
  { id: 'none', name: 'Original', description: 'Sin modificar la voz' },
  { id: 'grave', name: 'Grave', description: 'Más profunda y cálida' },
  { id: 'aguda', name: 'Aguda', description: 'Más brillante y fina' },
  { id: 'telefono', name: 'Teléfono', description: 'Banda estrecha 300–3400 Hz' },
  { id: 'radio', name: 'Radio', description: 'Saturación y compresión de radio' },
  { id: 'eco', name: 'Eco', description: 'Repeticiones que se apagan' },
  { id: 'cueva', name: 'Cueva', description: 'Reverberación amplia y apagada' },
  { id: 'coro', name: 'Coro', description: 'Voz duplicada y modulada' },
  { id: 'robot', name: 'Robot', description: 'Voz metálica y vibrada' },
];

export function voiceEffectPreset(id: VoiceEffectId | undefined): VoiceEffectPreset {
  return VOICE_EFFECTS.find((preset) => preset.id === id) ?? VOICE_EFFECTS[0];
}

export interface VoiceEffectChain {
  input: GainNode;
  output: GainNode;
  cleanup: () => void;
}

/**
 * Construye el grafo Web Audio de un efecto de voz para la vista previa.
 *
 * Es el equivalente (aproximado) de los filtros FFmpeg de `build_voice_filter`
 * en Rust, para que lo que se escucha al editar se parezca a lo exportado.
 * `intensity` (`0..1`) mezcla la señal procesada con la voz original: 0 deja la
 * voz intacta, 1 aplica el efecto completo y los valores intermedios lo suavizan.
 * El llamador conecta `source → chain.input` y `chain.output → gain → destino`.
 */
export function createVoiceEffectChain(
  ctx: AudioContext,
  effect: VoiceEffectId,
  intensity = 1,
): VoiceEffectChain {
  const nodes: AudioNode[] = [];
  const stoppables: AudioScheduledSourceNode[] = [];
  const track = <T extends AudioNode>(node: T): T => {
    nodes.push(node);
    return node;
  };
  const input = track(ctx.createGain());
  const output = track(ctx.createGain());
  const wire = (...chain: AudioNode[]) => {
    for (let index = 0; index < chain.length - 1; index += 1) {
      chain[index].connect(chain[index + 1]);
    }
  };
  const cleanup = () => {
    for (const source of stoppables) {
      try {
        source.stop();
      } catch {
        // Ya estaba detenido.
      }
    }
    for (const node of nodes) {
      try {
        node.disconnect();
      } catch {
        // Ya estaba desconectado.
      }
    }
  };

  const k = Math.min(Math.max(Number.isFinite(intensity) ? intensity : 1, 0), 1);
  if (effect === 'none' || k <= 1e-4) {
    wire(input, output);
    return { input, output, cleanup };
  }

  // Entrada/salida del efecto puro; luego se mezcla con la señal seca según `k`.
  const fxIn = track(ctx.createGain());
  const fxOut = track(ctx.createGain());

  switch (effect) {
    case 'grave': {
      const lows = track(ctx.createBiquadFilter());
      lows.type = 'lowshelf';
      lows.frequency.value = 140;
      lows.gain.value = 8;
      const highs = track(ctx.createBiquadFilter());
      highs.type = 'highshelf';
      highs.frequency.value = 3200;
      highs.gain.value = -5;
      const lowpass = track(ctx.createBiquadFilter());
      lowpass.type = 'lowpass';
      lowpass.frequency.value = 9000;
      lowpass.Q.value = 0.707;
      wire(fxIn, lows, highs, lowpass, fxOut);
      break;
    }
    case 'aguda': {
      const highpass = track(ctx.createBiquadFilter());
      highpass.type = 'highpass';
      highpass.frequency.value = 180;
      highpass.Q.value = 0.707;
      const lows = track(ctx.createBiquadFilter());
      lows.type = 'lowshelf';
      lows.frequency.value = 120;
      lows.gain.value = -4;
      const highs = track(ctx.createBiquadFilter());
      highs.type = 'highshelf';
      highs.frequency.value = 2800;
      highs.gain.value = 7;
      wire(fxIn, highpass, lows, highs, fxOut);
      break;
    }
    case 'telefono': {
      const highpass = track(ctx.createBiquadFilter());
      highpass.type = 'highpass';
      highpass.frequency.value = 300;
      highpass.Q.value = 0.8;
      const lowpass = track(ctx.createBiquadFilter());
      lowpass.type = 'lowpass';
      lowpass.frequency.value = 3400;
      lowpass.Q.value = 0.8;
      wire(fxIn, highpass, lowpass, fxOut);
      break;
    }
    case 'radio': {
      const highpass = track(ctx.createBiquadFilter());
      highpass.type = 'highpass';
      highpass.frequency.value = 450;
      highpass.Q.value = 0.8;
      const lowpass = track(ctx.createBiquadFilter());
      lowpass.type = 'lowpass';
      lowpass.frequency.value = 3000;
      lowpass.Q.value = 0.8;
      const shaper = track(ctx.createWaveShaper());
      const curve = new Float32Array(1024);
      for (let index = 0; index < curve.length; index += 1) {
        const x = (index / (curve.length - 1)) * 2 - 1;
        curve[index] = Math.tanh(x * 3);
      }
      shaper.curve = curve;
      shaper.oversample = '2x';
      const compressor = track(ctx.createDynamicsCompressor());
      compressor.threshold.value = -20;
      compressor.knee.value = 18;
      compressor.ratio.value = 4;
      compressor.attack.value = 0.005;
      compressor.release.value = 0.08;
      const makeup = track(ctx.createGain());
      makeup.gain.value = 1.6;
      wire(fxIn, highpass, lowpass, shaper, compressor, makeup, fxOut);
      break;
    }
    case 'eco': {
      const dry = track(ctx.createGain());
      dry.gain.value = 0.8;
      wire(fxIn, dry, fxOut);
      const taps: Array<[number, number]> = [
        [0.25, 0.35],
        [0.5, 0.18],
      ];
      for (const [seconds, gain] of taps) {
        const delay = track(ctx.createDelay(2));
        delay.delayTime.value = seconds;
        const wet = track(ctx.createGain());
        wet.gain.value = gain;
        wire(fxIn, delay, wet, fxOut);
      }
      break;
    }
    case 'cueva': {
      const dry = track(ctx.createGain());
      dry.gain.value = 0.75;
      const lowpass = track(ctx.createBiquadFilter());
      lowpass.type = 'lowpass';
      lowpass.frequency.value = 3500;
      lowpass.Q.value = 0.707;
      wire(lowpass, fxOut);
      wire(fxIn, dry, fxOut);
      const taps: Array<[number, number]> = [
        [0.12, 0.45],
        [0.24, 0.3],
        [0.36, 0.15],
      ];
      for (const [seconds, gain] of taps) {
        const delay = track(ctx.createDelay(2));
        delay.delayTime.value = seconds;
        const wet = track(ctx.createGain());
        wet.gain.value = gain;
        wire(fxIn, delay, wet, lowpass);
      }
      break;
    }
    case 'coro': {
      const dry = track(ctx.createGain());
      dry.gain.value = 0.75;
      wire(fxIn, dry, fxOut);
      const voices: Array<{ delay: number; rate: number; depth: number; gain: number }> = [
        { delay: 0.025, rate: 0.6, depth: 0.003, gain: 0.38 },
        { delay: 0.035, rate: 0.45, depth: 0.004, gain: 0.3 },
      ];
      for (const voice of voices) {
        const delay = track(ctx.createDelay(0.2));
        delay.delayTime.value = voice.delay;
        const lfo = track(ctx.createOscillator()) as OscillatorNode;
        lfo.frequency.value = voice.rate;
        const lfoGain = track(ctx.createGain());
        lfoGain.gain.value = voice.depth;
        lfo.connect(lfoGain);
        lfoGain.connect(delay.delayTime);
        const wet = track(ctx.createGain());
        wet.gain.value = voice.gain;
        wire(fxIn, delay, wet, fxOut);
        lfo.start();
        stoppables.push(lfo);
      }
      break;
    }
    case 'robot': {
      const carrier = track(ctx.createGain());
      carrier.gain.value = 0.55;
      const lfo = track(ctx.createOscillator()) as OscillatorNode;
      lfo.type = 'sine';
      lfo.frequency.value = 30;
      const lfoGain = track(ctx.createGain());
      lfoGain.gain.value = 0.45;
      lfo.connect(lfoGain);
      lfoGain.connect(carrier.gain);
      wire(fxIn, carrier, fxOut);
      lfo.start();
      stoppables.push(lfo);
      break;
    }
    default:
      wire(fxIn, fxOut);
      break;
  }

  if (k >= 1 - 1e-4) {
    wire(input, fxIn);
    wire(fxOut, output);
  } else {
    const dry = track(ctx.createGain());
    dry.gain.value = 1 - k;
    const wet = track(ctx.createGain());
    wet.gain.value = k;
    wire(input, dry, output);
    wire(input, fxIn);
    wire(fxOut, wet, output);
  }

  return { input, output, cleanup };
}
