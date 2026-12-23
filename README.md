# 北京地铁年轮

把北京 31 条线、987 公里轨道按通车先后盘成一圈圈年轮，再随年份一段段铺回城市里的 3D 里程碑网站。数据整理于 2026 年 12 月 23 日，22 号线按 12 月 26 日正式开通计入。

在线访问：https://zhujingjava.github.io/bjdt/

非官方作品，与北京地铁的建设和运营单位无关。

## 打开

纯静态页面，不用安装，也不用构建。双击 `index.html` 就能看，也可以放到任意静态托管上。3D 画面需要支持 WebGL2 的浏览器；不支持时会显示静态图和全部文字。

## 文件

| 位置 | 内容 |
| --- | --- |
| `index.html` | 页面和全部文字 |
| `css/site.css` | 样式 |
| `js/data.js` | 线路走向、车站开通日期、地形 |
| `js/scene.js` | 3D 画面，直接用 WebGL2 写成，没有第三方库 |
| `js/app.js` | 滚动时间线、柱图、路网探索、车站查询；每年年底的里程在文件开头的 `OFF` |
| `fonts/` | 字体子集 |
| `tools/subset_fonts.py` | 重新生成字体子集 |
| `tools/render_video.mjs` | 把网站渲染成视频 |

字体只包含页面用到的字。页面里加了新字，要重新运行 `python3 tools/subset_fonts.py 源字体目录`，否则新字会用系统字体显示。需要哪些源字体，写在脚本开头。

改了 `css/`、`js/` 或 `fonts/` 里的文件，把 `index.html` 和 `css/site.css` 里的 `?v=` 数字一起加 1，访客才不会看到旧缓存。

## 渲染成视频

需要 Google Chrome、Node.js 20 以上和 ffmpeg，电脑要有显卡，M 系列芯片的 Mac 就可以。

```bash
brew install node ffmpeg        # Mac；其他系统用各自的安装方式
cd tools
npm install
node render_video.mjs --test    # 先渲染 1 秒，看效果，估算全片要多久
node render_video.mjs           # 横屏 4K 60 帧，约 2 分 10 秒
```

成片在 `video/` 里。常用选项：

| 选项 | 作用 |
| --- | --- |
| `--portrait` | 竖屏 9:16 |
| `--full` | 保留每个节点的正文，约 3 分 45 秒 |
| `--quality 1080` | 1080p，渲染更快 |
| `--music 文件` | 加配乐，结尾自动淡出 |
| `--from 30 --to 40` | 只渲染第 30 到 40 秒 |
| `--still 5` | 导出第 5 秒的图片，可以做封面 |

其余选项见 `node render_video.mjs --help`。镜头顺序和每段的秒数在脚本的 `plan` 里改。

画面是一帧一帧截下来的，电脑慢只会多等一会儿，不会掉帧。按 Ctrl+C 停下时，已渲染的部分会保存。片尾有地图数据的署名，发布时请保留。

## 数据和授权

- 线路走向：© [OpenStreetMap 贡献者](https://www.openstreetmap.org/copyright)，按 [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/) 授权。`js/data.js` 里由它整理出的线路数据同样按 ODbL 提供。
- 地形：[Terrain Tiles](https://registry.opendata.aws/terrain-tiles/)（Mapzen）。
- 车站开通日期：整理自维基百科《北京地铁车站列表》，和新闻报道核对过。
- 里程和事件的出处：列在网站页尾。
- 字体：朱雀仿宋、Mona Sans、思源黑体的子集，按 SIL OFL 1.1 授权，见 `fonts/OFL.txt`。
