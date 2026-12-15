# Third-party notices

RootLatch builds on the work below. Each part keeps its own license, and the texts of those licenses follow the lists. The web app serves this file, together with NOTICE and LICENSE, at `/licenses.txt`.

## The web app

The site serves code from these packages:

| Package | Version | License | Copyright |
| --- | --- | --- | --- |
| Next.js | 16.5.0 | MIT | Copyright (c) 2025 Vercel, Inc. |
| React and React DOM | 19.3.1 | MIT | Copyright (c) Meta Platforms, Inc. and affiliates. |
| scheduler | 0.28.0 | MIT | Copyright (c) Meta Platforms, Inc. and affiliates. |
| @swc/helpers | 0.5.24 | Apache License 2.0 | 강동윤, the author the package names |
| Lenis | 1.3.30 | MIT | Copyright (c) 2024 darkroom.engineering |
| @noble/hashes and @noble/curves | 2.4.0 | MIT | Copyright (c) 2022 Paul Miller |
| @noble/ciphers | 2.4.0 | MIT | Copyright (c) 2022 Paul Miller<br>Copyright (c) 2016 Thomas Pornin |
| @noble/post-quantum | 0.7.1 | MIT | Copyright (c) 2024 Paul Miller |
| @scure/bip39 | 2.4.0 | MIT | Copyright (c) 2022 Patricio Palladino, Paul Miller |

To older browsers, Next.js also serves a file of polyfills built from these packages, all under the MIT License:

| Package | Version | Copyright |
| --- | --- | --- |
| core-js | 3.38.1 | Copyright (c) 2014-2024 Denis Pushkarev |
| whatwg-fetch | as bundled in Next.js 16.5.0 | Copyright (c) 2014-2023 GitHub, Inc. |
| object-assign | as bundled in Next.js 16.5.0 | Copyright (c) Sindre Sorhus |

**Icons.** The icons in `web/src/components/icons.tsx` are adapted from [Lucide](https://lucide.dev) and redrawn on a 20 by 20 grid. Lucide is under the ISC License, Copyright (c) 2026 Lucide Icons and Contributors. The Lucide icons derived from the Feather project are under the MIT License, Copyright (c) 2013-present Cole Bemis.

**Fonts.** Google Sans Flex (Copyright 2015 The Google Sans Flex Authors) and Google Sans Code (Copyright 2025 The Google Sans Code Project Authors), both under the SIL Open Font License 1.1, with no Reserved Font Name. The build fetches them from Google Fonts and the site serves them.

**Motion.** The following are adapted from Transitions.dev and used under the [Transitions.dev License](https://transitions.dev/terms.html). They are not covered by this repository's licenses:

- The staggered rise of the headings: the `wordIn` animation in `web/src/features/landing/landing.module.css`, with the `--stagger-*` settings in `web/src/app/globals.css`.
- The motion of the page `/rob/`: the rise of its words, the marks that take each other's place, the numbers that pop in and the dial that shakes its head, in `web/src/features/rob/rob.module.css` and `Dial.tsx`.
- The success check: `.t-success-check`, its `t-check-*` animations and the `--check-*` settings in `web/src/app/globals.css`, and the `.protectedBadge` rules that size it in `landing.module.css`.
- The soft light that follows the pointer over cards: `.glare` in `landing.module.css`, the `--tilt-glare-*` settings in `globals.css`, and the pointer tracking that sets `--tilt-gx` and `--tilt-gy` in `web/src/features/landing/LandingMotion.tsx`.
- The arrow that leans toward where a link leads: the `--learn-*` settings in `globals.css` and the arrow rules in `web/src/components/Button.module.css` and `web/src/components/TxStatus.module.css`.

## The practice chain

The page `/rob/` of the web app runs a Gno.land chain built from `practice/`. The file it loads, `web/public/practice/chain.wasm.br`, links [gno](https://github.com/gnolang/gno) v1.9.0, under the GNO Network General Public License v6 (its `tm2` part under the Apache License 2.0), and the Go packages gno uses. Each package is named with the text of its license in `web/public/practice/licenses.txt`, which the site serves at `/practice/licenses.txt`.

`web/src/features/rob/wasm_exec.js`, which runs a Go program in a browser, comes with Go 1.25.9 and is under its BSD 3-clause license: Copyright 2009 The Go Authors. Its text is in the same file.

## The Go module

`go/` depends on [gno](https://github.com/gnolang/gno) v1.9.0, under the GNO Network General Public License v6 (its `tm2` part under the Apache License 2.0), and on `golang.org/x/crypto`, under a BSD 3-clause license. The tests and `devchain` link gno, so a program built from them carries the terms of the GNO Network General Public License.

## Tools

The browser tests in `e2e/` drive Chrome with `playwright-core`, under the Apache License 2.0. They are not part of the site.

## License texts

### MIT License

For the packages and icons above that are under the MIT License, each with its copyright line:

```text
Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

### ISC License

For Lucide, with its copyright line:

```text
Permission to use, copy, modify, and/or distribute this software for any
purpose with or without fee is hereby granted, provided that the above
copyright notice and this permission notice appear in all copies.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES
WITH REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF
MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR
ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES
WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN
ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF
OR IN CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.
```

### SIL Open Font License 1.1

For Google Sans Flex and Google Sans Code, each with its copyright line:

```text
This Font Software is licensed under the SIL Open Font License, Version 1.1.
This license is copied below, and is also available with a FAQ at:
https://openfontlicense.org


-----------------------------------------------------------
SIL OPEN FONT LICENSE Version 1.1 - 26 February 2007
-----------------------------------------------------------

PREAMBLE
The goals of the Open Font License (OFL) are to stimulate worldwide
development of collaborative font projects, to support the font creation
efforts of academic and linguistic communities, and to provide a free and
open framework in which fonts may be shared and improved in partnership
with others.

The OFL allows the licensed fonts to be used, studied, modified and
redistributed freely as long as they are not sold by themselves. The
fonts, including any derivative works, can be bundled, embedded, 
redistributed and/or sold with any software provided that any reserved
names are not used by derivative works. The fonts and derivatives,
however, cannot be released under any other type of license. The
requirement for fonts to remain under this license does not apply
to any document created using the fonts or their derivatives.

DEFINITIONS
"Font Software" refers to the set of files released by the Copyright
Holder(s) under this license and clearly marked as such. This may
include source files, build scripts and documentation.

"Reserved Font Name" refers to any names specified as such after the
copyright statement(s).

"Original Version" refers to the collection of Font Software components as
distributed by the Copyright Holder(s).

"Modified Version" refers to any derivative made by adding to, deleting,
or substituting -- in part or in whole -- any of the components of the
Original Version, by changing formats or by porting the Font Software to a
new environment.

"Author" refers to any designer, engineer, programmer, technical
writer or other person who contributed to the Font Software.

PERMISSION & CONDITIONS
Permission is hereby granted, free of charge, to any person obtaining
a copy of the Font Software, to use, study, copy, merge, embed, modify,
redistribute, and sell modified and unmodified copies of the Font
Software, subject to the following conditions:

1) Neither the Font Software nor any of its individual components,
in Original or Modified Versions, may be sold by itself.

2) Original or Modified Versions of the Font Software may be bundled,
redistributed and/or sold with any software, provided that each copy
contains the above copyright notice and this license. These can be
included either as stand-alone text files, human-readable headers or
in the appropriate machine-readable metadata fields within text or
binary files as long as those fields can be easily viewed by the user.

3) No Modified Version of the Font Software may use the Reserved Font
Name(s) unless explicit written permission is granted by the corresponding
Copyright Holder. This restriction only applies to the primary font name as
presented to the users.

4) The name(s) of the Copyright Holder(s) or the Author(s) of the Font
Software shall not be used to promote, endorse or advertise any
Modified Version, except to acknowledge the contribution(s) of the
Copyright Holder(s) and the Author(s) or with their explicit written
permission.

5) The Font Software, modified or unmodified, in part or in whole,
must be distributed entirely under this license, and must not be
distributed under any other license. The requirement for fonts to
remain under this license does not apply to any document created
using the Font Software.

TERMINATION
This license becomes null and void if any of the above conditions are
not met.

DISCLAIMER
THE FONT SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND,
EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO ANY WARRANTIES OF
MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT
OF COPYRIGHT, PATENT, TRADEMARK, OR OTHER RIGHT. IN NO EVENT SHALL THE
COPYRIGHT HOLDER BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY,
INCLUDING ANY GENERAL, SPECIAL, INDIRECT, INCIDENTAL, OR CONSEQUENTIAL
DAMAGES, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING
FROM, OUT OF THE USE OR INABILITY TO USE THE FONT SOFTWARE OR FROM
OTHER DEALINGS IN THE FONT SOFTWARE.
```

### Apache License 2.0

For @swc/helpers and playwright-core: the text is in [LICENSE](LICENSE), and at https://www.apache.org/licenses/LICENSE-2.0.
