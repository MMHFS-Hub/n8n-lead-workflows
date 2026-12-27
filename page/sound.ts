let context: AudioContext | undefined;
let isOn = false;

export const hasSound = () => isOn;

export async function setSound(on: boolean) {
  isOn = on;
  if (!on) return;
  context ??= new AudioContext();
  await context.resume();
  ring(2);
}

/** The bell of a bicycle: two high tones that fade. */
export function ring(times = 1) {
  if (!isOn || !context) return;
  for (let i = 0; i < times * 2; i++) {
    const start = context.currentTime + i * 0.085 + (i > 1 ? 0.16 : 0);
    for (const [tone, loud] of [
      [2350, 0.05],
      [3120, 0.032],
      [5240, 0.012],
    ] as const) {
      const wave = new OscillatorNode(context, { frequency: tone });
      const gain = new GainNode(context, { gain: 0 });
      gain.gain.setValueAtTime(0, start);
      gain.gain.linearRampToValueAtTime(loud, start + 0.004);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.7);
      wave.connect(gain).connect(context.destination);
      wave.start(start);
      wave.stop(start + 0.72);
    }
  }
}

/** A closed door: a dull knock. */
export function knock() {
  if (!isOn || !context) return;
  const start = context.currentTime;
  const wave = new OscillatorNode(context, {
    frequency: 150,
    type: "triangle",
  });
  const gain = new GainNode(context, { gain: 0 });
  wave.frequency.exponentialRampToValueAtTime(60, start + 0.12);
  gain.gain.setValueAtTime(0.25, start);
  gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.18);
  wave.connect(gain).connect(context.destination);
  wave.start(start);
  wave.stop(start + 0.2);
}
