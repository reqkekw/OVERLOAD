// Two short original arrangements, scheduled on the audio clock.
const menu = [64, 71, 76, 78, 74, 71, 67, 71, 72, 76, 79, 76, 69, 72, 71, 66];
const battle = [52, 59, 64, 67, 66, 59, 62, 69, 60, 67, 72, 71, 57, 64, 69, 66];
const bass = [40, 38, 36, 33];

export class Music {
  private context: AudioContext;
  private volume: GainNode;
  private duck: GainNode;
  private step = 0;
  private next = 0;
  private fighting = false;
  private quietUntil = 0;

  constructor(context: AudioContext) {
    this.context = context;
    this.volume = context.createGain();
    this.duck = context.createGain();
    this.volume.connect(this.duck).connect(context.destination);
    window.setInterval(() => this.schedule(), 50);
  }

  update(fighting: boolean, level: number) {
    this.volume.gain.setTargetAtTime(level, this.context.currentTime, 0.04);
    if (this.fighting !== fighting) {
      this.fighting = fighting;
      this.step = 0;
      this.next = this.context.currentTime + 0.12;
    }
  }

  soften(duration: number) {
    const now = this.context.currentTime;
    this.quietUntil = Math.max(this.quietUntil, now + duration);
    const gain = this.duck.gain;
    gain.cancelScheduledValues(now);
    gain.setTargetAtTime(0.13, now, 0.005);
    gain.setTargetAtTime(1, this.quietUntil, 0.15);
  }

  private note(midi: number, length: number, level: number, wave: OscillatorType) {
    const osc = this.context.createOscillator();
    const envelope = this.context.createGain();
    osc.type = wave;
    osc.frequency.value = 440 * 2 ** ((midi - 69) / 12);
    envelope.gain.setValueAtTime(0, this.next);
    envelope.gain.linearRampToValueAtTime(level, this.next + 0.025);
    envelope.gain.exponentialRampToValueAtTime(0.0001, this.next + length);
    osc.connect(envelope).connect(this.volume);
    osc.start(this.next);
    osc.stop(this.next + length);
  }

  private schedule() {
    if (this.context.state !== 'running') return;
    const now = this.context.currentTime;
    this.next = Math.max(this.next, now);
    const beat = this.fighting ? 0.255 : 0.405;
    while (this.next < now + 0.12) {
      const root = bass[Math.floor(this.step / 4)];
      if (this.step % 4 === 0) {
        this.note(root, beat * 5, 0.071, 'sine');
        this.note(root + 19, beat * 4, 0.022, 'sine');
      }
      if (this.fighting && this.step % 2 === 0) this.note(root + 12, 0.19, 0.05, 'triangle');
      const melody = this.fighting ? battle : menu;
      this.note(melody[this.step], beat * 2.3, 0.038, this.fighting ? 'triangle' : 'sine');
      this.step = (this.step + 1) % melody.length;
      this.next += beat;
    }
  }
}
