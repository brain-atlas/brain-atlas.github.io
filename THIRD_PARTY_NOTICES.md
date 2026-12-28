# Third-party notices

The [GNU Affero General Public License v3.0](LICENSE) (`AGPL-3.0-only`) covers
original project code and documentation. It does not relicense third-party
software or data assets; data terms are listed in
[`DATA_LICENSES.md`](DATA_LICENSES.md).

## Go runtime and standard library

The optional standalone executable includes compiled portions of the
[Go](https://go.dev/) runtime and standard library. The exact toolchain version
is recorded in each executable and can be inspected with `go version -m`.

> Copyright 2009 The Go Authors.
>
> Redistribution and use in source and binary forms, with or without
> modification, are permitted provided that the following conditions are met:
>
> - Redistributions of source code must retain the above copyright notice, this
>   list of conditions and the following disclaimer.
> - Redistributions in binary form must reproduce the above copyright notice,
>   this list of conditions and the following disclaimer in the documentation
>   and/or other materials provided with the distribution.
> - Neither the name of Google LLC nor the names of its contributors may be used
>   to endorse or promote products derived from this software without specific
>   prior written permission.
>
> THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS “AS IS”
> AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE
> IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE
> ARE DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT OWNER OR CONTRIBUTORS BE
> LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR
> CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF
> SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS
> INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN
> CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE)
> ARISING IN ANY WAY OUT OF THE USE OF THIS SOFTWARE, EVEN IF ADVISED OF THE
> POSSIBILITY OF SUCH DAMAGE.

Canonical license: <https://go.dev/LICENSE>.

## three.js

The deployed application includes [three.js](https://threejs.org/) 0.188.0.

> The MIT License
>
> Copyright © 2010-2026 three.js authors
>
> Permission is hereby granted, free of charge, to any person obtaining a copy
> of this software and associated documentation files (the "Software"), to deal
> in the Software without restriction, including without limitation the rights
> to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
> copies of the Software, and to permit persons to whom the Software is
> furnished to do so, subject to the following conditions:
>
> The above copyright notice and this permission notice shall be included in
> all copies or substantial portions of the Software.
>
> THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
> IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
> FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
> AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
> LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
> OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
> SOFTWARE.

## Lesson parsing and validation

The lesson-contract source depends on the following runtime packages. They are
present in the source distribution and lockfile; the static viewer bundle includes
them when a lesson entry point imports the contract subsystem:

- [unified](https://github.com/unifiedjs/unified) 11.0.5 — MIT — Copyright © 2015 Titus Wormer;
- [remark-parse](https://github.com/remarkjs/remark/tree/main/packages/remark-parse) 11.0.0 — MIT — Copyright © 2014 Titus Wormer;
- [remark-frontmatter](https://github.com/remarkjs/remark-frontmatter) 5.0.0 — MIT — Copyright © 2017 Titus Wormer; and
- [yaml](https://eemeli.org/yaml/) 2.9.1 — ISC — Copyright Eemeli Aro.

(Development-only test suites also use [Ajv](https://ajv.js.org/) 8.20.0 — MIT — Copyright © 2015–2021 Evgeny Poberezkin — for offline asset-contract schema checks and validator parity tests; Ajv is not shipped in the static viewer or standalone binary.)

For the MIT-licensed packages above:

> Permission is hereby granted, free of charge, to any person obtaining a copy of
> this software and associated documentation files (the “Software”), to deal in the
> Software without restriction, including without limitation the rights to use,
> copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the
> Software, and to permit persons to whom the Software is furnished to do so,
> subject to the following conditions:
>
> The above copyright notice and this permission notice shall be included in all
> copies or substantial portions of the Software.
>
> THE SOFTWARE IS PROVIDED “AS IS”, WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
> IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS
> FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR
> COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN
> AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION
> WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.

For the ISC-licensed `yaml` package:

> Permission to use, copy, modify, and/or distribute this software for any purpose
> with or without fee is hereby granted, provided that the above copyright notice
> and this permission notice appear in all copies.
>
> THE SOFTWARE IS PROVIDED “AS IS” AND THE AUTHOR DISCLAIMS ALL WARRANTIES WITH
> REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF MERCHANTABILITY AND
> FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR ANY SPECIAL, DIRECT, INDIRECT,
> OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES WHATSOEVER RESULTING FROM LOSS OF USE,
> DATA OR PROFITS, WHETHER IN AN ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS
> ACTION, ARISING OUT OF OR IN CONNECTION WITH THE USE OR PERFORMANCE OF THIS
> SOFTWARE.

Build-time and transitive dependencies and their declared licenses are recorded in
`package-lock.json`. They include MIT, MPL-2.0, Apache-2.0, BSD-3-Clause, ISC, and
0BSD components.

## Local browser-LLM runtime

The optional, opt-in local AI Assistant dynamically loads the following
MIT-licensed runtime components only after explicit user action. Optional
external model weights are **not** bundled with the repository or standalone
binary; their terms and verification records are documented in
[`DATA_LICENSES.md`](DATA_LICENSES.md).

### `@wllama/wllama` 4.1.0 and `@wllama/wllama-compat` 4.1.0

`@wllama/wllama` includes the WebAssembly binding and embedded runtime;
`@wllama/wllama-compat` (`package.json` declares `"license": "MIT"`, no separate
license file in the npm tarball) supplies the optional Asyncify/non-relaxed-SIMD
compatibility `wllama.wasm` bundled same-origin for Safari/iOS and older
browsers. Note: upstream uses the British spelling `LICENCE`
(<https://github.com/ngxson/wllama/blob/master/LICENCE>), which is included in
the installed `@wllama/wllama` 4.1.0 npm package and reproduced verbatim below:

> MIT License
>
> Copyright (c) 2024 Xuan Son NGUYEN
>
> Permission is hereby granted, free of charge, to any person obtaining a copy
> of this software and associated documentation files (the "Software"), to deal
> in the Software without restriction, including without limitation the rights
> to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
> copies of the Software, and to permit persons to whom the Software is
> furnished to do so, subject to the following conditions:
>
> The above copyright notice and this permission notice shall be included in all
> copies or substantial portions of the Software.
>
> THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
> IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
> FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
> AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
> LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
> OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
> SOFTWARE.

### `llama.cpp` (compiled inside `wllama.wasm`)

`wllama.wasm` bundles compiled code from
[`llama.cpp`](https://github.com/ggml-org/llama.cpp) (pinned submodule commit
`08c00f2becc85024ef5cb4d705e402bf9a65b0a0` in `@wllama/wllama@4.1.0`, tag commit
`334dd6b449006215d73f6597d35143a486aac088`, verified 2026-12-21 confirming
`Copyright (c) 2023-2026 The ggml authors`). Canonical license:
<https://github.com/ggml-org/llama.cpp/blob/master/LICENSE>.

> MIT License
>
> Copyright (c) 2023-2026 The ggml authors
>
> Permission is hereby granted, free of charge, to any person obtaining a copy
> of this software and associated documentation files (the "Software"), to deal
> in the Software without restriction, including without limitation the rights
> to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
> copies of the Software, and to permit persons to whom the Software is
> furnished to do so, subject to the following conditions:
>
> The above copyright notice and this permission notice shall be included in all
> copies or substantial portions of the Software.
>
> THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
> IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
> FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
> AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
> LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
> OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
> SOFTWARE.

### Vendored runtime, Blood WASM core, and agent primitives (`browser-llm-wasm@a0b2015`)

`src/llm/urls.js`, `src/llm/thinking-parser.js`, `src/llm/runtime.js`,
`src/llm/command-agent.js`, and `src/llm/blood-core/{browser_llm_core.wasm,bridge.js,host-builtins.js}`
adapt MIT-licensed runtime, agent, and freestanding Blood `wasm32-unknown-unknown`
primitives from `browser-llm-wasm@a0b2015` (originally vendored at `25fd058`;
`LICENSE` and `packages/sdk/LICENSE`; Blood WASM core SHA-256
`428bbf88290d06eab9ece03380ae0468c324236303f45f97c88600c2e7856070`):

> MIT License
>
> Copyright (c) 2026 Steve Hay
>
> Permission is hereby granted, free of charge, to any person obtaining a copy
> of this software and associated documentation files (the "Software"), to deal
> in the Software without restriction, including without limitation the rights
> to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
> copies of the Software, and to permit persons to whom the Software is
> furnished to do so, subject to the following conditions:
>
> The above copyright notice and this permission notice shall be included in all
> copies or substantial portions of the Software.
>
> THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
> IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
> FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
> AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
> LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
> OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
> SOFTWARE.
