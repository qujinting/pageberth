# Third-Party Notices

存念（Pageberth）项目自有代码采用 [MIT License](LICENSE)。本文件记录项目和 `pageberth-mcp` 桥接器使用的生产依赖；这些第三方组件继续适用各自的许可证，并不因本项目采用 MIT 而改变。

依赖清单根据当前锁文件解析的已安装生产依赖生成（`pnpm licenses list --prod --json`，2026-12-23）；平台相关的可选依赖可能随安装环境不同而变化。完整许可证原文与各包的版权声明见 [THIRD_PARTY_LICENSES.txt](THIRD_PARTY_LICENSES.txt)。

## 许可证分布

| SPDX 标识 | 数量 |
|---|---:|
| MIT | 252 |
| ISC | 13 |
| BlueOak-1.0.0 | 9 |
| BSD-3-Clause | 8 |
| Apache-2.0 | 6 |
| MPL-2.0 | 4 |
| BSD-2-Clause | 2 |
| MIT-0 | 2 |
| (MIT OR Apache2) | 1 |
| (MIT OR CC0-1.0) | 1 |
| 0BSD | 1 |
| CC0-1.0 | 1 |

其中 MPL-2.0 组件来自 BlockNote（文件级弱著佐权）；Apache-2.0 组件包括 MCP SDK、ECharts 等；本次生产依赖审计未发现 GPL、LGPL 或 AGPL 组件。

## 生产依赖清单

| 软件包 | 版本 | 许可证 | 主页 |
|---|---|---|---|
| @asamuzakjp/css-color | 5.1.11 | MIT | <https://github.com/asamuzaK/cssColor#readme> |
| @asamuzakjp/dom-selector | 7.1.1 | MIT | <https://github.com/asamuzaK/domSelector#readme> |
| @asamuzakjp/generational-cache | 1.0.1 | MIT | <https://github.com/asamuzaK/generationalCache> |
| @asamuzakjp/nwsapi | 2.3.9 | MIT | <http://javascript.nwbox.com/nwsapi/> |
| @blocknote/core | 0.58.0 | MPL-2.0 | <https://github.com/TypeCellOS/BlockNote> |
| @blocknote/mantine | 0.58.0 | MPL-2.0 | <https://github.com/TypeCellOS/BlockNote> |
| @blocknote/react | 0.58.0 | MPL-2.0 | <https://github.com/TypeCellOS/BlockNote> |
| @blocknote/server-util | 0.58.0 | MPL-2.0 | <https://github.com/TypeCellOS/BlockNote> |
| @bramus/specificity | 2.4.6 | MIT | <https://github.com/bramus/specificity#readme> |
| @csstools/color-helpers | 6.1.3 | MIT-0 | <https://github.com/csstools/postcss-plugins/tree/main/packages/color-helpers#readme> |
| @csstools/css-calc | 3.4.4 | MIT | <https://github.com/csstools/postcss-plugins/tree/main/packages/css-calc#readme> |
| @csstools/css-color-parser | 4.2.8 | MIT | <https://github.com/csstools/postcss-plugins/tree/main/packages/css-color-parser#readme> |
| @csstools/css-parser-algorithms | 4.0.3 | MIT | <https://github.com/csstools/postcss-plugins/tree/main/packages/css-parser-algorithms#readme> |
| @csstools/css-syntax-patches-for-csstree | 1.1.17 | MIT-0 | <https://github.com/csstools/postcss-plugins/tree/main/packages/css-syntax-patches-for-csstree#readme> |
| @csstools/css-tokenizer | 4.0.3 | MIT | <https://github.com/csstools/postcss-plugins/tree/main/packages/css-tokenizer#readme> |
| @exodus/bytes | 1.16.0 | MIT | <https://github.com/ExodusOSS/bytes> |
| @fastify/accept-negotiator | 2.1.3 | MIT | <https://github.com/fastify/accept-negotiator#readme> |
| @fastify/ajv-compiler | 4.0.9 | MIT | <https://github.com/fastify/ajv-compiler#readme> |
| @fastify/busboy | 3.2.7 | MIT | <https://github.com/fastify/busboy#readme> |
| @fastify/cookie | 11.1.5 | MIT | <https://github.com/fastify/fastify-cookie#readme> |
| @fastify/deepmerge | 3.2.4 | MIT | <https://github.com/fastify/deepmerge#readme> |
| @fastify/error | 4.3.0 | MIT | <https://github.com/fastify/fastify-error#readme> |
| @fastify/fast-json-stringify-compiler | 5.2.0 | MIT | <https://github.com/fastify/fast-json-stringify-compiler#readme> |
| @fastify/formbody | 8.0.2 | MIT | <https://github.com/fastify/fastify-formbody#readme> |
| @fastify/forwarded | 3.1.2 | MIT | <https://github.com/fastify/forwarded#readme> |
| @fastify/merge-json-schemas | 0.2.2 | MIT | <https://github.com/fastify/merge-json-schemas#readme> |
| @fastify/multipart | 9.4.0 | MIT | <https://github.com/fastify/fastify-multipart#readme> |
| @fastify/proxy-addr | 5.1.3 | MIT | <https://github.com/fastify/proxy-addr#readme> |
| @fastify/send | 4.2.1 | MIT | <https://github.com/fastify/send#readme> |
| @fastify/static | 8.3.0 | MIT | <https://github.com/fastify/fastify-static> |
| @floating-ui/core | 1.8.0 | MIT | <https://floating-ui.com> |
| @floating-ui/dom | 1.8.0 | MIT | <https://floating-ui.com> |
| @floating-ui/react | 0.27.20 | MIT | <https://floating-ui.com/docs/react> |
| @floating-ui/react-dom | 2.1.9 | MIT | <https://floating-ui.com/docs/react-dom> |
| @floating-ui/utils | 0.2.12 | MIT | <https://floating-ui.com> |
| @handlewithcare/prosemirror-inputrules | 0.1.4 | MIT | — |
| @hocuspocus/common | 4.11.0 | MIT | <https://hocuspocus.dev> |
| @hocuspocus/provider | 4.11.0 | MIT | <https://hocuspocus.dev> |
| @hocuspocus/server | 4.11.0 | MIT | <https://hocuspocus.dev> |
| @isaacs/cliui | 9.0.0 | BlueOak-1.0.0 | <https://github.com/isaacs/cliui#readme> |
| @lifeomic/attempt | 3.1.0 | MIT | <https://github.com/lifeomic/attempt#readme> |
| @lukeed/ms | 2.0.2 | MIT | <https://github.com/lukeed/ms#readme> |
| @mantine/core | 9.9.1 | MIT | <https://mantine.dev/> |
| @mantine/hooks | 9.9.1 | MIT | <https://mantine.dev> |
| @modelcontextprotocol/client | 2.6.0 | Apache-2.0 | <https://modelcontextprotocol.io> |
| @modelcontextprotocol/core | 2.6.0 | Apache-2.0 | <https://modelcontextprotocol.io> |
| @modelcontextprotocol/server | 2.6.0 | Apache-2.0 | <https://modelcontextprotocol.io> |
| @opentelemetry/api | 1.9.1 | Apache-2.0 | <https://github.com/open-telemetry/opentelemetry-js/tree/main/api> |
| @pinojs/redact | 0.4.0 | MIT | <https://github.com/pinojs/redact#readme> |
| @shikijs/types | 4.6.1 | MIT | <https://github.com/shikijs/shiki#readme> |
| @shikijs/vscode-textmate | 10.1.0 | MIT | <https://github.com/shikijs/vscode-textmate#readme> |
| @tiptap/core | 3.35.2 | MIT | <https://tiptap.dev> |
| @tiptap/extension-bold | 3.35.2 | MIT | <https://tiptap.dev> |
| @tiptap/extension-code | 3.35.2 | MIT | <https://tiptap.dev> |
| @tiptap/extension-italic | 3.35.2 | MIT | <https://tiptap.dev> |
| @tiptap/extension-strike | 3.35.2 | MIT | <https://tiptap.dev> |
| @tiptap/extension-text | 3.35.2 | MIT | <https://tiptap.dev> |
| @tiptap/extension-underline | 3.35.2 | MIT | <https://tiptap.dev> |
| @tiptap/extensions | 3.35.2 | MIT | <https://tiptap.dev> |
| @tiptap/pm | 3.35.2 | MIT | <https://tiptap.dev> |
| @tiptap/react | 3.35.2 | MIT | <https://tiptap.dev> |
| @types/hast | 3.0.5 | MIT | <https://github.com/DefinitelyTyped/DefinitelyTyped/tree/master/types/hast> |
| @types/react | 19.3.4 | MIT | <https://github.com/DefinitelyTyped/DefinitelyTyped/tree/master/types/react> |
| @types/react-dom | 19.3.0 | MIT | <https://github.com/DefinitelyTyped/DefinitelyTyped/tree/master/types/react-dom> |
| @types/unist | 3.0.3 | MIT | <https://github.com/DefinitelyTyped/DefinitelyTyped/tree/master/types/unist> |
| @types/use-sync-external-store | 0.0.6 | MIT | <https://github.com/DefinitelyTyped/DefinitelyTyped/tree/master/types/use-sync-external-store> |
| abstract-logging | 2.0.1 | MIT | <https://github.com/jsumners/abstract-logging#readme> |
| address | 1.2.2 | MIT | <https://github.com/node-modules/address#readme> |
| agentkeepalive | 3.5.3 | MIT | <https://github.com/node-modules/agentkeepalive#readme> |
| ajv | 8.20.0 | MIT | <https://ajv.js.org> |
| ajv-formats | 3.0.1 | MIT | <https://github.com/ajv-validator/ajv-formats#readme> |
| ali-oss | 6.23.0 | MIT | <https://github.com/ali-sdk/ali-oss> |
| any-promise | 1.3.0 | MIT | <http://github.com/kevinbeaty/any-promise> |
| async-mutex | 0.5.0 | MIT | <https://github.com/DirtyHairy/async-mutex#readme> |
| atomic-sleep | 1.0.0 | MIT | <https://github.com/davidmarkclements/atomic-sleep#readme> |
| avvio | 9.3.1 | MIT | <https://github.com/fastify/avvio#readme> |
| balanced-match | 4.0.4 | MIT | <https://github.com/juliangruber/balanced-match#readme> |
| better-sqlite3 | 13.2.0 | MIT | <http://github.com/WiseLibs/better-sqlite3> |
| bidi-js | 1.1.0 | MIT | <https://github.com/lojjic/bidi-js#readme> |
| bowser | 1.9.4 | MIT | <https://github.com/lancedikson/bowser> |
| brace-expansion | 5.1.5 | MIT | <https://github.com/juliangruber/brace-expansion#readme> |
| builtin-status-codes | 3.0.0 | MIT | <https://github.com/bendrucker/builtin-status-codes#readme> |
| call-bind-apply-helpers | 1.0.2 | MIT | <https://github.com/ljharb/call-bind-apply-helpers#readme> |
| call-bound | 1.0.4 | MIT | <https://github.com/ljharb/call-bound#readme> |
| clsx | 2.1.1 | MIT | <https://github.com/lukeed/clsx#readme> |
| content-disposition | 0.5.4 | MIT | <https://github.com/jshttp/content-disposition#readme> |
| content-type | 1.0.5 | MIT | <https://github.com/jshttp/content-type#readme> |
| cookie | 1.1.1, 2.0.2 | MIT | <https://github.com/jshttp/cookie#readme> |
| copy-to | 2.0.1 | MIT | <https://github.com/node-modules/copy-to> |
| core-util-is | 1.0.3 | MIT | <https://github.com/isaacs/core-util-is#readme> |
| cross-spawn | 7.1.2 | MIT | <https://github.com/moxystudio/node-cross-spawn> |
| crossws | 0.4.17 | MIT | <https://crossws.h3.dev> |
| css-tree | 3.2.1 | MIT | <https://github.com/csstree/csstree#readme> |
| csstype | 3.2.4 | MIT | <https://github.com/frenic/csstype#readme> |
| data-urls | 7.0.0 | MIT | <https://github.com/jsdom/data-urls#readme> |
| dateformat | 2.2.0 | MIT | <https://github.com/felixge/node-dateformat> |
| debug | 4.4.3 | MIT | <https://github.com/debug-js/debug#readme> |
| decimal.js | 10.6.0 | MIT | <https://github.com/MikeMcl/decimal.js#readme> |
| default-user-agent | 1.0.0 | MIT | <https://github.com/node-modules/default-user-agent> |
| depd | 2.0.0 | MIT | <https://github.com/dougwilson/nodejs-depd#readme> |
| dequal | 2.0.3 | MIT | <https://github.com/lukeed/dequal#readme> |
| destroy | 1.2.0 | MIT | <https://github.com/stream-utils/destroy#readme> |
| detect-node-es | 1.1.0 | MIT | <https://github.com/thekashey/detect-node> |
| digest-header | 1.1.0 | MIT | <https://github.com/node-modules/digest-header> |
| dunder-proto | 1.0.1 | MIT | <https://github.com/es-shims/dunder-proto#readme> |
| echarts | 6.1.0 | Apache-2.0 | <https://echarts.apache.org> |
| ee-first | 1.1.1 | MIT | <https://github.com/jonathanong/ee-first#readme> |
| end-of-stream | 1.4.5 | MIT | <https://github.com/mafintosh/end-of-stream> |
| end-or-error | 1.0.1 | MIT | <https://github.com/stream-utils/end-or-error> |
| entities | 6.0.1, 9.0.0 | BSD-2-Clause | <https://github.com/fb55/entities#readme> |
| es-define-property | 1.0.1 | MIT | <https://github.com/ljharb/es-define-property#readme> |
| es-errors | 1.3.0 | MIT | <https://github.com/ljharb/es-errors#readme> |
| es-object-atoms | 1.1.2 | MIT | <https://github.com/ljharb/es-object-atoms#readme> |
| escape-html | 1.0.3 | MIT | <https://github.com/component/escape-html#readme> |
| eventsource | 3.0.7 | MIT | <https://github.com/EventSource/eventsource#readme> |
| eventsource-parser | 3.1.1 | MIT | <https://github.com/rexxars/eventsource-parser#readme> |
| extend-shallow | 2.0.1 | MIT | <https://github.com/jonschlinkert/extend-shallow> |
| fast-decode-uri-component | 1.0.1 | MIT | <https://github.com/delvedor/fast-decode-uri-component#readme> |
| fast-deep-equal | 3.1.3 | MIT | <https://github.com/epoberezkin/fast-deep-equal#readme> |
| fast-equals | 5.4.8 | MIT | <https://github.com/planttheidea/fast-equals#readme> |
| fast-json-stringify | 7.4.2 | MIT | <https://github.com/fastify/fast-json-stringify#readme> |
| fast-querystring | 1.1.2 | MIT | <https://github.com/anonrig/fast-querystring#readme> |
| fast-uri | 3.1.9, 4.2.4 | BSD-3-Clause | <https://github.com/fastify/fast-uri> |
| fastify | 5.12.10 | MIT | <https://fastify.dev/> |
| fastify-plugin | 5.1.0, 6.0.1 | MIT | <https://github.com/fastify/fastify-plugin#readme> |
| fastq | 1.20.5 | ISC | <https://github.com/mcollina/fastq#readme> |
| find-my-way | 9.10.2 | MIT | <https://github.com/delvedor/find-my-way#readme> |
| foreground-child | 3.3.1 | ISC | <https://github.com/tapjs/foreground-child#readme> |
| formstream | 1.5.3 | MIT | <https://github.com/node-modules/formstream#readme> |
| frimousse | 0.4.0 | MIT | <https://frimousse.liveblocks.io> |
| function-bind | 1.1.2 | MIT | <https://github.com/Raynos/function-bind> |
| get-intrinsic | 1.3.0 | MIT | <https://github.com/ljharb/get-intrinsic#readme> |
| get-nonce | 1.0.1 | MIT | <https://github.com/theKashey/get-nonce> |
| get-proto | 1.0.1 | MIT | <https://github.com/ljharb/get-proto#readme> |
| get-ready | 1.0.0 | MIT | <https://github.com/node-modules/ready#readme> |
| glob | 11.1.0 | BlueOak-1.0.0 | <https://github.com/isaacs/node-glob#readme> |
| gopd | 1.2.0 | MIT | <https://github.com/ljharb/gopd#readme> |
| has-symbols | 1.1.0 | MIT | <https://github.com/ljharb/has-symbols#readme> |
| hasown | 2.0.4 | MIT | <https://github.com/inspect-js/hasOwn#readme> |
| html-encoding-sniffer | 6.0.0 | MIT | <https://github.com/jsdom/html-encoding-sniffer#readme> |
| http-errors | 2.0.1 | MIT | <https://github.com/jshttp/http-errors#readme> |
| humanize-ms | 1.2.1 | MIT | <https://github.com/node-modules/humanize-ms#readme> |
| iconv-lite | 0.6.3 | MIT | <https://github.com/ashtuchkin/iconv-lite> |
| inherits | 2.0.4 | ISC | <https://github.com/isaacs/inherits#readme> |
| ipaddr.js | 2.5.0 | MIT | <https://github.com/whitequark/ipaddr.js#readme> |
| is-class-hotfix | 0.0.6 | MIT | <https://github.com/miguelmota/is-class> |
| is-extendable | 0.1.1 | MIT | <https://github.com/jonschlinkert/is-extendable> |
| is-potential-custom-element-name | 1.0.1 | MIT | <https://github.com/mathiasbynens/is-potential-custom-element-name> |
| is-type-of | 1.4.0 | MIT | <https://github.com/node-modules/is-type-of> |
| isarray | 1.0.0 | MIT | <https://github.com/juliangruber/isarray> |
| isexe | 2.0.0 | ISC | <https://github.com/isaacs/isexe#readme> |
| isomorphic.js | 0.2.5 | MIT | <https://github.com/dmonad/isomorphic.js#readme> |
| isstream | 0.1.2 | MIT | <https://github.com/rvagg/isstream> |
| jackspeak | 4.2.3 | BlueOak-1.0.0 | <https://github.com/isaacs/jackspeak#readme> |
| jose | 6.3.1 | MIT | <https://github.com/panva/jose> |
| js-base64 | 2.6.4 | BSD-3-Clause | <https://github.com/dankogai/js-base64#readme> |
| jsdom | 29.1.1 | MIT | <https://github.com/jsdom/jsdom#readme> |
| json-schema-ref-resolver | 3.0.1 | MIT | <https://github.com/fastify/json-schema-ref-resolver#readme> |
| json-schema-traverse | 1.0.0 | MIT | <https://github.com/epoberezkin/json-schema-traverse#readme> |
| jstoxml | 2.2.9 | MIT | <http://github.com/davidcalhoun/jstoxml> |
| kleur | 4.1.5 | MIT | <https://github.com/lukeed/kleur#readme> |
| lib0 | 0.2.121, 1.0.0-rc.36 | MIT | <https://github.com/dmonad/lib0#readme> |
| light-my-request | 6.8.4 | BSD-3-Clause | <https://github.com/fastify/light-my-request#readme> |
| lodash | 4.18.1 | MIT | <https://lodash.com/> |
| lru-cache | 11.6.0 | BlueOak-1.0.0 | <https://github.com/isaacs/node-lru-cache#readme> |
| lucide-react | 0.553.0 | ISC | <https://lucide.dev> |
| math-intrinsics | 1.1.0 | MIT | <https://github.com/es-shims/math-intrinsics#readme> |
| mdn-data | 2.27.1 | CC0-1.0 | <https://developer.mozilla.org> |
| merge-descriptors | 1.0.3 | MIT | <https://github.com/sindresorhus/merge-descriptors#readme> |
| mime | 2.6.0, 3.0.0 | MIT | <https://github.com/broofa/mime#readme> |
| minimatch | 10.2.6 | BlueOak-1.0.0 | <https://github.com/isaacs/minimatch#readme> |
| minimist | 1.2.8 | MIT | <https://github.com/minimistjs/minimist> |
| minipass | 7.1.3 | BlueOak-1.0.0 | <https://github.com/isaacs/minipass#readme> |
| mkdirp | 0.5.6 | MIT | <https://github.com/substack/node-mkdirp#readme> |
| ms | 2.1.3 | MIT | <https://github.com/vercel/ms#readme> |
| mz | 2.7.0 | MIT | <https://github.com/normalize/mz#readme> |
| node-addon-api | 8.9.2 | MIT | <https://github.com/nodejs/node-addon-api> |
| node-hex | 1.0.1 | MIT | <https://github.com/node-modules/node-hex#readme> |
| nodemailer | 11.1.0 | MIT | <https://github.com/nodemailer/nodemailer#readme> |
| object-assign | 4.1.1 | MIT | <https://github.com/sindresorhus/object-assign#readme> |
| object-inspect | 1.14.0 | MIT | <https://github.com/inspect-js/object-inspect> |
| on-exit-leak-free | 2.1.2 | MIT | <https://github.com/mcollina/on-exit-or-gc#readme> |
| once | 1.4.0 | ISC | <https://github.com/isaacs/once#readme> |
| orderedmap | 2.1.1 | MIT | <https://github.com/marijnh/orderedmap#readme> |
| os-name | 1.0.3 | MIT | <https://github.com/sindresorhus/os-name#readme> |
| osx-release | 1.1.0 | MIT | <https://github.com/sindresorhus/osx-release#readme> |
| package-json-from-dist | 1.0.1 | BlueOak-1.0.0 | <https://github.com/isaacs/package-json-from-dist#readme> |
| parse5 | 8.0.0, 8.1.1 | MIT | <https://parse5.js.org> |
| path-key | 3.1.1 | MIT | <https://github.com/sindresorhus/path-key#readme> |
| path-scurry | 2.0.2 | BlueOak-1.0.0 | <https://github.com/isaacs/path-scurry#readme> |
| pause-stream | 0.0.11 | (MIT OR Apache2) | <https://github.com/dominictarr/pause-stream#readme> |
| pino | 10.4.0 | MIT | <https://getpino.io> |
| pino-abstract-transport | 3.0.0 | MIT | <https://github.com/pinojs/pino-abstract-transport#readme> |
| pino-std-serializers | 7.1.0 | MIT | <https://github.com/pinojs/pino-std-serializers#readme> |
| pkce-challenge | 5.0.2 | MIT | <https://github.com/crouchcd/pkce-challenge#readme> |
| platform | 1.3.6 | MIT | <https://github.com/bestiejs/platform.js#readme> |
| process-nextick-args | 2.0.1 | MIT | <https://github.com/calvinmetcalf/process-nextick-args> |
| process-warning | 5.1.1 | MIT | <https://github.com/fastify/fastify-warning#readme> |
| prosemirror-changeset | 2.4.7 | MIT | — |
| prosemirror-commands | 1.7.2 | MIT | — |
| prosemirror-dropcursor | 1.8.4 | MIT | — |
| prosemirror-gapcursor | 1.4.1 | MIT | <https://github.com/prosemirror/prosemirror-gapcursor#readme> |
| prosemirror-highlight | 0.16.0 | MIT | <https://github.com/ocavue/prosemirror-highlight#readme> |
| prosemirror-history | 1.5.3 | MIT | — |
| prosemirror-inputrules | 1.7.0 | MIT | — |
| prosemirror-keymap | 1.2.3 | MIT | <https://github.com/prosemirror/prosemirror-keymap#readme> |
| prosemirror-model | 1.25.13 | MIT | — |
| prosemirror-schema-list | 1.6.1 | MIT | — |
| prosemirror-state | 1.4.4 | MIT | <https://github.com/prosemirror/prosemirror-state#readme> |
| prosemirror-tables | 1.8.5 | MIT | <https://github.com/ProseMirror/prosemirror-tables#readme> |
| prosemirror-transform | 1.13.0 | MIT | — |
| prosemirror-view | 1.44.4 | MIT | — |
| pump | 3.0.4 | MIT | <https://github.com/mafintosh/pump#readme> |
| punycode | 2.3.1 | MIT | <https://mths.be/punycode> |
| qs | 6.17.2 | BSD-3-Clause | <https://github.com/ljharb/qs> |
| quick-format-unescaped | 4.0.4 | MIT | <https://github.com/davidmarkclements/quick-format#readme> |
| react | 19.3.1 | MIT | <https://react.dev/> |
| react-dom | 19.3.1 | MIT | <https://react.dev/> |
| react-fast-compare | 3.2.4 | MIT | <https://github.com/FormidableLabs/react-fast-compare> |
| react-number-format | 5.4.5 | MIT | <https://s-yadav.github.io/react-number-format/docs/intro> |
| react-remove-scroll | 2.7.2 | MIT | <https://github.com/theKashey/react-remove-scroll#readme> |
| react-remove-scroll-bar | 2.3.9 | MIT | <https://github.com/theKashey/react-remove-scroll-bar#readme> |
| react-router | 7.18.7 | MIT | <https://github.com/remix-run/react-router#readme> |
| react-router-dom | 7.18.7 | MIT | <https://github.com/remix-run/react-router#readme> |
| react-style-singleton | 2.2.3 | MIT | <https://github.com/theKashey/react-style-singleton#readme> |
| readable-stream | 2.3.8 | MIT | <https://github.com/nodejs/readable-stream#readme> |
| real-require | 1.0.0 | MIT | <https://github.com/pinojs/real-require> |
| require-from-string | 2.0.2 | MIT | <https://github.com/floatdrop/require-from-string#readme> |
| ret | 0.5.1 | MIT | <https://github.com/fent/ret.js#readme> |
| reusify | 1.1.0 | MIT | <https://github.com/mcollina/reusify#readme> |
| rfdc | 1.4.1 | MIT | <https://github.com/davidmarkclements/rfdc#readme> |
| rope-sequence | 1.3.4 | MIT | <https://github.com/marijnh/rope-sequence#readme> |
| safe-buffer | 5.1.2, 5.2.1 | MIT | <https://github.com/feross/safe-buffer> |
| safe-regex2 | 5.1.2 | MIT | <https://github.com/fastify/safe-regex2> |
| safe-stable-stringify | 2.5.0 | MIT | <https://github.com/BridgeAR/safe-stable-stringify#readme> |
| safer-buffer | 2.1.2 | MIT | <https://github.com/ChALkeR/safer-buffer#readme> |
| sax | 1.6.2 | BlueOak-1.0.0 | <https://github.com/isaacs/sax-js#readme> |
| saxes | 6.0.0 | ISC | <https://github.com/lddubeau/saxes#readme> |
| scheduler | 0.28.0 | MIT | <https://react.dev/> |
| sdk-base | 2.0.1 | MIT | <https://github.com/node-modules/sdk-base#readme> |
| secure-json-parse | 4.1.1 | BSD-3-Clause | <https://github.com/fastify/secure-json-parse#readme> |
| semver | 5.7.3, 7.8.6 | ISC | <https://github.com/npm/node-semver#readme> |
| set-cookie-parser | 2.7.3, 4.1.0 | MIT | <https://github.com/nfriedly/set-cookie-parser> |
| setprototypeof | 1.2.0 | ISC | <https://github.com/wesleytodd/setprototypeof> |
| shebang-command | 2.0.0 | MIT | <https://github.com/kevva/shebang-command#readme> |
| shebang-regex | 3.0.0 | MIT | <https://github.com/sindresorhus/shebang-regex#readme> |
| side-channel | 1.1.1 | MIT | <https://github.com/ljharb/side-channel#readme> |
| side-channel-list | 1.0.1 | MIT | <https://github.com/ljharb/side-channel-list#readme> |
| side-channel-map | 1.0.1 | MIT | <https://github.com/ljharb/side-channel-map#readme> |
| side-channel-weakmap | 1.0.2 | MIT | <https://github.com/ljharb/side-channel-weakmap#readme> |
| signal-exit | 4.1.0 | ISC | <https://github.com/tapjs/signal-exit#readme> |
| sonic-boom | 4.2.1 | MIT | <https://github.com/pinojs/sonic-boom#readme> |
| source-map-js | 1.3.0 | BSD-3-Clause | <https://github.com/7rulnik/source-map-js> |
| split2 | 4.2.0 | ISC | <https://github.com/mcollina/split2#readme> |
| statuses | 1.5.0, 2.0.2 | MIT | <https://github.com/jshttp/statuses#readme> |
| stream-http | 2.8.2 | MIT | <https://github.com/jhiesey/stream-http#readme> |
| stream-wormhole | 1.1.0 | MIT | <https://github.com/node-modules/stream-wormhole> |
| string_decoder | 1.1.1 | MIT | <https://github.com/nodejs/string_decoder> |
| symbol-tree | 3.2.4 | MIT | <https://github.com/jsdom/js-symbol-tree#symbol-tree> |
| tabbable | 6.5.3 | MIT | <https://github.com/focus-trap/tabbable#readme> |
| tagged-tag | 1.0.0 | MIT | <https://github.com/sindresorhus/tagged-tag#readme> |
| thenify | 3.3.1 | MIT | <https://github.com/thenables/thenify#readme> |
| thenify-all | 1.6.0 | MIT | <https://github.com/thenables/thenify-all#readme> |
| thread-stream | 4.2.1 | MIT | <https://github.com/mcollina/thread-stream#readme> |
| through | 2.3.8 | MIT | <https://github.com/dominictarr/through> |
| tldts | 7.6.9 | MIT | <https://github.com/remusao/tldts#readme> |
| tldts-core | 7.6.9 | MIT | <https://github.com/remusao/tldts#readme> |
| to-arraybuffer | 1.0.1 | MIT | <https://github.com/jhiesey/to-arraybuffer#readme> |
| toad-cache | 3.7.4 | MIT | <https://github.com/kibertoad/toad-cache> |
| toidentifier | 1.0.1 | MIT | <https://github.com/component/toidentifier#readme> |
| tough-cookie | 6.1.1 | BSD-3-Clause | <https://github.com/salesforce/tough-cookie> |
| tr46 | 6.0.0 | MIT | <https://github.com/jsdom/tr46#readme> |
| tslib | 2.3.0, 2.9.1 | 0BSD | <https://www.typescriptlang.org/> |
| type-fest | 5.10.0 | (MIT OR CC0-1.0) | <https://github.com/sindresorhus/type-fest#readme> |
| undici | 7.30.5 | MIT | <https://undici.nodejs.org> |
| unescape | 1.0.1 | MIT | <https://github.com/jonschlinkert/unescape> |
| urllib | 2.44.1 | MIT | <https://github.com/node-modules/urllib> |
| use-callback-ref | 1.3.3 | MIT | — |
| use-sidecar | 1.1.3 | MIT | <https://github.com/theKashey/use-sidecar> |
| use-sync-external-store | 1.6.0 | MIT | <https://github.com/facebook/react#readme> |
| util-deprecate | 1.0.2 | MIT | <https://github.com/TooTallNate/util-deprecate> |
| utility | 1.18.0 | MIT | <https://github.com/node-modules/utility> |
| w3c-keyname | 2.2.8 | MIT | <https://github.com/marijnh/w3c-keyname#readme> |
| w3c-xmlserializer | 5.0.0 | MIT | <https://github.com/jsdom/w3c-xmlserializer#readme> |
| webidl-conversions | 8.0.1 | BSD-2-Clause | <https://github.com/jsdom/webidl-conversions#readme> |
| whatwg-mimetype | 5.0.0 | MIT | <https://github.com/jsdom/whatwg-mimetype#readme> |
| whatwg-url | 16.0.1 | MIT | <https://github.com/jsdom/whatwg-url#readme> |
| which | 2.0.2 | ISC | <https://github.com/isaacs/node-which#readme> |
| win-release | 1.1.1 | MIT | <https://github.com/sindresorhus/win-release#readme> |
| wrappy | 1.0.2 | ISC | <https://github.com/npm/wrappy> |
| xml-name-validator | 5.0.0 | Apache-2.0 | <https://github.com/jsdom/xml-name-validator#readme> |
| xml2js | 0.6.2 | MIT | <https://github.com/Leonidas-from-XIV/node-xml2js> |
| xmlbuilder | 11.0.1 | MIT | <http://github.com/oozcitak/xmlbuilder-js> |
| xmlchars | 2.2.0 | MIT | <https://github.com/lddubeau/xmlchars#readme> |
| xtend | 4.0.2 | MIT | <https://github.com/Raynos/xtend> |
| y-prosemirror | 1.3.7 | MIT | <https://github.com/yjs/y-prosemirror#readme> |
| y-protocols | 1.0.7 | MIT | <https://github.com/yjs/y-protocols#readme> |
| yjs | 13.6.33 | MIT | <https://docs.yjs.dev> |
| zod | 4.3.6 | MIT | <https://zod.dev> |
| zrender | 6.1.0 | BSD-3-Clause | <https://github.com/ecomfe/zrender#readme> |

## 再分发时的注意点

- MIT、ISC、BSD、Apache-2.0 等许可证要求保留适当的版权与许可声明；Apache-2.0 还要求保留上游的 NOTICE（如有）。
- BlockNote 的 MPL-2.0 文件适用文件级弱著佐权。使用未修改的原版依赖时保留声明；如修改这些文件，需按 MPL-2.0 提供对应源码。
- 本文件供工程合规参考；具体权利义务以各依赖包附带的许可证原文为准。
