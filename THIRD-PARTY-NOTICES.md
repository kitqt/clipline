# Third-party notices

Clipline itself is licensed under the GNU General Public License, version 3 or later (see [LICENSE](LICENSE), or `LICENSE.txt` in the installed app). It contains the following software by other people.

## Software in the installers

| Software | Version | Licence | Source code |
|---|---|---|---|
| OBS Studio (`libobs` and its plug-ins), as changed by Streamlabs | 32.1.1sl33 | GPL-2.0-or-later | [streamlabs/obs-studio, tag 32.1.1sl33](https://github.com/streamlabs/obs-studio/tree/32.1.1sl33) (commit `fbe90e4d5118f394455b16a0aa76fb1a4d016727`); original: [obsproject/obs-studio](https://github.com/obsproject/obs-studio) |
| obs-studio-node, by Streamlabs | 0.27.41 | GPL-2.0-or-later | [streamlabs/obs-studio-node, tag 0.27.41](https://github.com/streamlabs/obs-studio-node/tree/0.27.41) (commit `f3e4ab28af4544d75f780d44f4bc35bf453b0ea3`) |
| node-window-rendering, by Streamlabs (Mac only) | 1.0.22 | GPL-2.0-or-later in its source files and LICENSE; its `package.json` says MIT | [streamlabs/node-window-rendering, tag 1.0.22](https://github.com/streamlabs/node-window-rendering/tree/1.0.22) (commit `5547c54edc975712dd510030baa1c65bf3b1f385`) |
| Libraries used by OBS Studio, among them FFmpeg, x264 and Mbed TLS | 2025-08-23sl4 | Various, see their source | [streamlabs/obs-deps, release 2025-08-23sl4](https://github.com/streamlabs/obs-deps/releases/tag/2025-08-23sl4) |
| FFmpeg, for editing clips and making preview pictures | 7.1.5, the copy that comes with the engine | GPL-3.0-or-later | [ffmpeg.org](https://ffmpeg.org/download.html). Built as part of the OBS libraries in the row above |
| Electron, with Chromium and Node.js | 43.10.1 | MIT; Chromium and its parts under many licences, listed in `LICENSES.chromium.html` in the installed app | [electron/electron, tag v43.10.1](https://github.com/electron/electron/tree/v43.10.1) |
| React and React DOM (with Scheduler) | 19.3.1 | MIT, text below | [facebook/react](https://github.com/facebook/react) |
| Phosphor Icons | 2.1.10 | MIT, text below | [phosphor-icons/react](https://github.com/phosphor-icons/react) |
| Inter (font) | 5.3.2 | SIL Open Font License 1.1, text below | [rsms/inter](https://github.com/rsms/inter) |

The engine files come unchanged from the release archives that Streamlabs publishes for version 0.27.41. The installers leave out the parts Clipline does not use; `electron-builder.config.mjs` lists them. In a Mac installer the files are signed again, which changes only the signature inside each file.

The Windows installer may download the Microsoft Visual C++ Redistributable from Microsoft. It is not part of Clipline: the Free Software Foundation's [GPL FAQ](https://www.gnu.org/licenses/gpl-faq.html#WindowsRuntimeAndGPL) says its files may not be shipped together with a GPL program.

OBS, Streamlabs, Discord and other names belong to their owners. Clipline is not affiliated with or endorsed by them.

## If you pass Clipline on

You may copy, share, change and sell Clipline. In short, the GPL asks that you:

1. include the licence text and keep all copyright notices, including this file;
2. give everyone who receives the app from you the complete source code for exactly that version, or a clear way to get it for as long as you offer the app. That covers Clipline, the engine and FFmpeg in the versions above, and the scripts that build them;
3. say clearly what you changed, and when;
4. pass it on under the same licence, without adding restrictions.

This is a summary, not legal advice. The [licence](LICENSE) itself is what counts, sections 4 to 6 in particular.

## Open points for the owner, before the first release

- **Keep your own copy of the source code.** The links above lead to other people's servers. If they disappear while Clipline is still offered, providing the source remains your duty. Storing the source archives next to each release solves this.
- **The engine's smaller parts have not been checked one by one.** The installers leave out Chromium and the plug-ins for NDI, DeckLink, WebRTC, VLC and VST. What remains comes almost without licence texts, and some of these licences ask for their text to be included.
- **Video formats.** Clips use H.264 and AAC, which are covered by patents in some countries. That is separate from the licences above. Ask a lawyer if you plan to sell Clipline.

---

## Licence texts

### React, React DOM, Scheduler

MIT License

Copyright (c) Meta Platforms, Inc. and affiliates.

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

### Phosphor Icons

MIT License

Copyright (c) 2020 Phosphor Icons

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

### Inter

Copyright 2016 The Inter Project Authors (https://github.com/rsms/inter)

```
This Font Software is licensed under the SIL Open Font License, Version 1.1.
This license is copied below, and is also available with a FAQ at:
http://scripts.sil.org/OFL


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
