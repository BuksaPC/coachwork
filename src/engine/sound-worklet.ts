/**
 * Portions derived from engine-sim by AngeTheGreat (Ange Yaghi), MIT
 *
 * Copyright 2022 AngeTheGreat (Ange Yaghi)
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
 */
import { EngineSoundCore, type SoundControls } from './sound-core';
import type { SoundModel } from './sound-model';

// AudioWorkletGlobalScope is not in TypeScript's DOM lib. These declarations emit no browser globals.
declare const sampleRate: number;
declare abstract class AudioWorkletProcessor {
  readonly port: MessagePort;
  constructor(options?: unknown);
  abstract process(inputs: Float32Array[][], outputs: Float32Array[][]): boolean;
}
declare function registerProcessor(name: string, processor: typeof AudioWorkletProcessor): void;

class EngineProcessor extends AudioWorkletProcessor {
  private readonly core: EngineSoundCore;
  private running = true;
  constructor(options?: { processorOptions: { model: SoundModel; controls: SoundControls } }) {
    super(options);
    const config = options!.processorOptions;
    this.core = new EngineSoundCore(config.model, sampleRate, config.controls);
    this.port.onmessage = (event: MessageEvent<{ stop?: boolean; controls?: Partial<SoundControls> }>) => {
      if (event.data.stop) this.running = false;
      if (event.data.controls) this.core.setControls(event.data.controls);
    };
  }
  process(_inputs: Float32Array[][], outputs: Float32Array[][]): boolean {
    const mono = outputs[0]?.[0];
    if (!this.running) { mono?.fill(0); return false; }
    if (mono) this.core.render(mono);
    return true;
  }
}
registerProcessor('coachwork-engine', EngineProcessor);
