# Third-party notices

## engine-sim

Portions derived from engine-sim by AngeTheGreat (Ange Yaghi), MIT.
Source: https://github.com/ange-yaghi/engine-sim

The crank-angle chamber/runner approximation and synthesis filters in `src/engine/sound*.ts`
are adapted from its combustion_chamber, gas_system, exhaust_system, intake,
synthesizer, jitter_filter, leveling_filter and convolution_filter approach.
The on-demand detailed dyno in `src/engine/cycle/*.ts` adapts the gas_system
compressible-flow/control-volume, camshaft, standard_valvetrain, vtec_valvetrain,
and combustion_chamber runner/primary concepts into an independent TypeScript
Wiebe-cycle approximation. Each cycle module carries attribution; the MIT license
below covers these adaptations as well.
No recorded impulse responses or other audio assets are included.

```text
Copyright 2022 AngeTheGreat (Ange Yaghi)

Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
```
