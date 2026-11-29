# Public voice recordings

Both vowel clips come from Kenney Vleugels’s *Voiceover Pack #1* (2015). The original credits name Jeffrey M. Smith and Giselle as the voice actors. The pack is released under CC0 1.0 Universal. [Publisher](https://kenney.nl/assets/voiceover-pack) · [Release announcement](https://opengameart.org/content/voiceover-pack-40-lines) · [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/)

| File | Credited performer | Original recording | Excerpt (seconds, end exclusive) |
|---|---|---|---|
| `voice-a.wav` | Jeffrey M. Smith | `Male/you_lose.ogg` | 0.586–0.926, a falling rounded vowel inside the second syllable |
| `voice-b.wav` | Giselle | `Female/9.ogg` | 0.178–0.478, a rising vowel within the count |

The original ZIP is 1,851,632 bytes, SHA-256 `a5194df2f05f7ec439a8d4c1a7c20ba12ffe700d363a0733ae6fa826846af458`. [Source archive](https://kenney.nl/media/pages/assets/voiceover-pack/3f7f168698-1677589897/kenney_voiceover-pack.zip)

FFmpeg decoded the originals to 24,000 Hz mono floating-point samples. Each excerpt was trimmed, had its mean subtracted, received 216-sample half-cosine fades at both ends and was peak-normalized to −3 dBFS before conversion to little-endian PCM16. A has 8,160 samples and B has 7,200. Autocorrelation with 40 ms windows and 10 ms steps gave median F0 of approximately 173 Hz and 328 Hz. The release clips retain the original duration and natural pitch inflection.

| File | SHA-256 |
|---|---|
| `Male/you_lose.ogg` | 0.586–0.926 | 第二个音节内向下回落的圆唇元音，0.340 秒 |
| `voice-b.wav` | Giselle | `Female/9.ogg` | 0.178–0.478 | 数词内部向上展开的元音，0.300 秒 |

下载的压缩包为 `kenney_voiceover-pack.zip`，共 1,851,632 字节。SHA-256 为 `a5194df2f05f7ec439a8d4c1a7c20ba12ffe700d363a0733ae6fa826846af458`。[原始 ZIP](https://kenney.nl/media/pages/assets/voiceover-pack/3f7f168698-1677589897/kenney_voiceover-pack.zip)

## 剪裁与核对

两段均由 FFmpeg 解码为 24,000 Hz 单声道浮点采样，按上表区间裁剪并减去该段均值。两端各 216 个采样采用半余弦淡入淡出，峰值调整为 −3 dBFS，最后舍入为小端 16 位 PCM WAV。A 有 8,160 个采样，B 有 7,200 个采样，均保留原录音选段的时长和音高。以 40 ms 自相关窗、10 ms 步进估算，片段 A 的中位基频约 173 Hz，片段 B 约 328 Hz。两段均带自然滑音。

| 文件 | SHA-256 |
|---|---|
| `Male/you_lose.ogg` | `6544b106f384eea4dd4c3e885b708c0b2781311381db317527d47118ed15a0c0` |
| `Female/9.ogg` | `5c3c028540584ff83b50624513babef783eb9710db86433183d4ceb7c64d7abd` |
| `voice-a.wav` | `7fb671c873f148e2ddfcea273b8631652eea1bba646c2a380c4900b396bb3ba7` |
| `voice-b.wav` | `3664dc6de29f7580c3600ef1de9f51391d6a127403c8c6e2d9ebf52eefbb85f9` |

## License notice from the source archive

> Voiceover Pack #1
>
> by  Kenney Vleugels (Kenney.nl)
>
> ------------------------------
>
> License (Creative Commons Zero, CC0)
> http://creativecommons.org/publicdomain/zero/1.0/
>
> You may use these assets in personal and commercial projects.
> Credit (Kenney or www.kenney.nl) would be nice but is not mandatory.
>
> ------------------------------
>
> Donate:   http://support.kenney.nl
> Request:  http://request.kenney.nl
>
> Follow on Twitter for updates:
> @KenneyNL
