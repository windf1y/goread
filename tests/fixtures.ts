import fs from 'node:fs';
import path from 'node:path';
import AdmZip from 'adm-zip';
import iconv from 'iconv-lite';

export interface FixtureFile {
  name: string;
  mime: string;
  buffer: Buffer;
  format: string;
  title: string;
  author?: string;
}

const ASSETS = path.resolve('tests/fixtures/assets');

function xml(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

const STORY_CHAPTERS: { title: string; paragraphs: string[] }[] = [
  {
    title: '第一章 雾从海上来',
    paragraphs: [
      '雾是在凌晨四点漫进港口的。先是吞没了防波堤最远的那盏灯，然后顺着潮湿的石阶一级一级往上爬，把整条望海路都泡在一种乳白色的安静里。',
      '林晚推开旧书店二楼的木窗，咸涩的风立刻钻进来，掀动桌上那本摊开的航海日志。纸页停在一行褪色的蓝墨水字迹上：十一月十七日，东北风三级，灯塔未亮。',
      '她在这座港口长大，却从未听说过一座不亮的灯塔。外婆留下的东西不多，一只樟木箱，几件旧毛衣，还有一把黄铜钥匙，钥匙柄上刻着两个字——雾港。',
      '楼下传来邮差按铃的声音。这个年代已经很少有人寄信，可每月十七号，总有一封没有署名的信准时送到书店。信封是厚实的米色棉纸，封口压着一枚小小的灯塔火漆印。',
      '“又是给您的。”邮差把信递过来，帽檐上还挂着细小的水珠，“说起来也怪，我在这条街送了十二年信，从没见过寄信的人。”',
      '林晚道了谢，用裁纸刀小心地拆开封口。信纸上只有一行钢笔字，笔锋瘦硬：潮水退去的时候，旧船票会带你找到答案。',
      '她把信纸举到窗边，对着灰白的天光看了很久。雾气里隐约传来一声悠长的汽笛，像是从很远的海面飘来，又像是从许多年前传来。',
      '外婆生前最后那段日子，常在傍晚独自坐在窗前，望着港口的方向发呆。有一次林晚问她在看什么，外婆只是笑了笑，说在等一艘不会靠岸的船。',
      '那时她以为那只是老人的呓语。直到整理遗物时，她在外婆的针线盒底发现了一张泛黄的旧船票，上面印着“海鸥号”，日期是一九八七年十一月十七日。',
      '她将船票夹进航海日志，恰好是写着“灯塔未亮”的那一页。黄铜钥匙在掌心微微发凉，像一枚沉睡多年的贝壳，终于等到了涨潮的时刻。',
      '楼下的挂钟敲了七下。林晚换上一件深灰色的呢子外套，把信、船票和钥匙一起放进帆布包。她决定去码头看看，趁雾还没有散尽。',
      '望海路的尽头是十七级青石台阶，常年被潮气浸得发亮。台阶下面，废弃多年的候船室铁门半掩着，门楣上“雾港客运码头”几个字已经剥落得只剩轮廓。',
      '她正要推门，里面却先传出一声轻响，像是有人碰倒了一只搪瓷杯。一个穿旧夹克的年轻男人探出头来，手里举着一支手电筒，神情比她还要惊讶。',
      '“这里不开放。”他说，语气顿了顿，又补了一句，“除非，你带着一张旧船票。”',
    ],
  },
  {
    title: '第二章 灯塔守夜人',
    paragraphs: [
      '年轻男人叫周屿，自称是港口档案馆的临时管理员。他说自己正在整理一批上世纪八十年代的航运资料，却在候船室的储物柜里发现了一本没有归还的借阅登记簿，于是顺着地址找到了这里。',
      '林晚把黄铜钥匙放在覆满灰尘的柜台上。钥匙碰着木面，发出清脆的一声。周屿盯着看了几秒，转身从柜台下面摸出一只上了锁的铁皮盒，盒盖上同样刻着“雾港”两个字。',
      '锁簧弹开的时候，一股旧纸和樟脑混合的气味涌出来。盒子里整整齐齐码着几十封信，每一封都压着灯塔火漆印，每一封的收信人都是同一个名字：林素秋。那是外婆的名字。',
      '“我见过这些笔迹。”周屿从中抽出一封，对着手电的光展开，“档案馆里有一批未寄出的航海日志，落款都是同一个人——顾怀山，一九八七年雾港灯塔的守夜人。”',
      '雾港灯塔建在港口东侧的礁石上，光绪年间由英国人设计，后来几经修缮，直到新跨海大桥通车那一年才正式停用。在更早的时候，它是所有夜航船只唯一的眼睛。',
      '周屿说，关于顾怀山的记录在十年前被人借走，之后就再也没有还回来。档案馆的老馆长曾念叨过，那本日志里记着一次没有发生的海难，还有一艘凭空消失的船。',
      '信里没有惊天动地的秘密，多是些琐碎日常：今天补了灯塔的玻璃罩，昨夜风浪大，海鸥撞在栏杆上，前日收到素秋寄来的书，封面是蓝色的，像退潮后的天。',
      '最后一封信却只写了半页，墨迹在“如果那晚我能早一点点亮”几个字后面晕开，仿佛写字的人被什么突然打断了。落款处没有日期，只有一枚按得格外深的火漆印。',
      '“海鸥号。”林晚轻声念出船票上的名字。周屿抬起头，目光在手电筒的冷光里闪了一下。他显然也听过这个名字，却像在犹豫该不该把剩下的话说完。',
      '就在两人沉默的间隙，候船室尽头的铁门被风猛地推开，灰白的海雾裹着水汽灌进来。雾里出现了一星昏黄的光，一明，一灭，再一明。',
      '“是灯塔。”周屿的声音低了下去，“可它已经整整二十年没有亮过了。”',
    ],
  },
  {
    title: '第三章 潮汐邮局',
    paragraphs: [
      '他们沿着防波堤朝光亮走去。雾浓得化不开，脚下的水泥路却意外地干燥，像被某种看不见的力量隔开了潮气。',
      '灯塔的铁门虚掩着，门锁早已锈死。林晚把黄铜钥匙插进去的时候，并没有抱太大希望，钥匙却在锁芯里轻轻转了一圈，仿佛一直在等它。',
      '旋梯盘旋而上，一共一百四十七级。周屿数到一半便不再说话，只听得见两人的脚步声，以及墙壁里隐隐传来的、类似钟表走动的滴答声。',
      '顶层的灯室里，巨大的菲涅尔透镜缓慢旋转。那束穿过浓雾的光，正是从这盏本该废弃的灯里射出去的。可灯室里空无一人，只有一张铺着蓝格桌布的桌子，上面放着一台老式打字机。',
      '打字机上夹着一张纸，纸上刚刚多出一行字：欢迎来到潮汐邮局。这里的每一封信，都寄往尚未发生的昨晚。',
      '桌角放着一本潮汐表。周屿翻到十一月的页面，发现十七日那一栏被人用红笔圈了起来，在旁边写着“最佳寄信时间：凌晨四点零七分”。而今天，恰好也是十一月十七日。',
      '“潮汐邮局……”林晚想起外婆笔记本扉页上画过的小图案，正是这座灯塔。下面有一行更小的字：当雾大到看不清前路，就把信寄给昨天的自己。',
      '键盘旁压着一叠空白信纸，纸张的纹理与每月寄到书店的信封一模一样。林晚的手有些发抖。她终于明白，那些准时出现的匿名信，并不来自某个活着的陌生人。',
      '“所以，信是外婆寄给我的？”她问。周屿没有立刻回答，只把航海日志推到她面前。日志里夹着一张黑白照片，照片上两个年轻人并肩站在灯塔下，女孩笑得眉眼弯弯，正是年轻时的外婆。',
      '照片背面写着：素秋，等我点亮这一夜的灯，就回去娶你。——怀山，一九八七。十一。十七。',
      '灯塔的光束再次扫过灯室，在墙面投下两道长长的影子。林晚忽然听见打字机自己响了一声，接着，又一声。',
    ],
  },
  {
    title: '第四章 未寄出的信',
    paragraphs: [
      '打字机吐出的信纸上只有短短几行：那晚海鸥号遇上大雾，罗盘失灵，船上载着四十三名赶夜路的乘客。顾怀山提前收到了气象站的预警，可灯塔的点火器坏了，他跑上旋梯时，只来得及点亮备用油灯。',
      '信纸在指间微微颤动。林晚仿佛看见三十多年前的那个雨夜，一个年轻人举着油灯在风里奔跑，雨水模糊了眼睛，整座港口都在等那束光。',
      '海鸥号最终没有沉没。一位老渔民在雾里看见灯塔的微光，硬是凭着记忆把船引进了内港。可顾怀山却因为擅自使用备用燃料，被免去了守夜人的职务。',
      '更让人难过的是，他在下礁石的时候摔伤了腿，从此再也没能回到灯塔。那本没有归还的航海日志，就是他托人送进档案馆的，里面夹着所有没来得及寄出的信。',
      '“那外婆为什么一直在等？”林晚问。周屿指着信纸最末一行：请转告素秋，不必等了，我这样的人，给不了她安稳的日子。',
      '原来外婆从来没有收到这些话。她只收到过前半箱信，以为顾怀山在某个风平浪静的清晨离开了港口。后来她离开雾港，去外地教书，结婚，生女，把这段往事锁进了针线盒。',
      '每年的十一月十七日，她仍会独自坐到黄昏。直到很多年以后，外孙女在旧书店的二楼打开那扇窗。',
      '灯室里安静极了，只听见透镜转动的轻响。林晚在打字机前坐下，把白纸卷了进去。她不知道该写给谁，手指却先于思绪落在了按键上。',
      '“外婆，信我收到了。书店很好，窗外的海也很好。您等的那艘船，其实早就靠岸了。”',
      '写到这里，她的眼眶忽然发热。周屿默默走到栏杆边，把空间留给了她。雾在灯外轻轻翻涌，像一本被风慢慢翻动的书。',
      '最后，她在信末添了一句：顾爷爷，灯塔一直亮着。然后她在信封上写下“林素秋 收”，投进了桌旁那只绿色的邮筒。',
    ],
  },
  {
    title: '第五章 雾散以后',
    paragraphs: [
      '邮筒里传来一声很轻的响动，像是有枚硬币落进了深井。灯塔的光束停了一拍，接着比刚才更稳、更亮地转了一圈，穿透了整片海雾。',
      '天色渐渐泛白。从灯室的窗户望出去，可以看见雾的边缘正在退回海面，露出防波堤、泊位和远处青灰色的岛屿。新的一天从潮声中醒来。',
      '周屿从随身的帆布包里拿出一只牛皮纸档案袋，里面是一叠复印的航海日志，纸页边角已经卷曲。“这些本来应该交给你。我查过旧书市的产权记录，书店现在的登记人是你。”',
      '林晚接过日志，翻到最后一页。除了潮汐和风向的记录，页脚还有一行小字：如果有人拿着旧船票来到这里，请告诉素秋，那晚的灯亮了，所有人都平安到家。',
      '她忽然明白，等待本身并不是外婆的遗憾。真正的遗憾，是那些没能说出口的话。而现在，它们穿过三十多年的雾，终于被递到了该收到的人手里。',
      '下楼的时候，林晚把铁门重新锁好。锈迹斑斑的门牌在晨光里泛着暖色，墙角不知什么时候开出了一簇淡紫色的小花。',
      '回到书店已经快八点。她烧了一壶水，把船票、黄铜钥匙和那叠信放进樟木箱，又久违地铺开一张信纸。',
      '“致来书店的你：如果你读到这里，说明雾已经散了。书架第三层最右边有一本蓝色封面的书，请替我把它放回窗边。也许某个凌晨，会有人循着光来取。”',
      '她把信折好，投进门口那根绿色的邮筒。远处传来轮船离港的长鸣，清晰，明亮，一点也不像从许多年前传来。',
    ],
  },
];

export function storyChapters(): { title: string; paragraphs: string[] }[] {
  return STORY_CHAPTERS;
}

export function makeTxt(): Buffer {
  const lines: string[] = [];
  for (const chapter of STORY_CHAPTERS) {
    lines.push(chapter.title);
    for (const paragraph of chapter.paragraphs) lines.push(`　　${paragraph}`);
    lines.push('');
  }
  return Buffer.from(lines.join('\r\n'), 'utf8');
}

export function makeGb18030Txt(): Buffer {
  const text = ['第一章 远山', '　　青石镇的春天总是来得很慢。', '　　邮差沿着山路走了整整一个上午，才把那封从南方寄来的信送到木匠铺。', '第二章 归人', '　　木匠放下手里的刨子，信封上的字迹已经被雨水晕开。'].join('\r\n');
  return iconv.encode(text, 'gb18030');
}

export function makeShortUtf16Txt(): Buffer {
  const text = ['Chapter 1 A Quiet Morning', 'The kettle sang softly on the stove while rain tapped against the window.', '', 'Chapter 2 The Long Road', 'By noon the clouds had lifted and a pale sun followed them down the hill.'].join('\r\n');
  return Buffer.concat([Buffer.from([0xff, 0xfe]), iconv.encode(text, 'utf16-le')]);
}

export function makeEpub(): Buffer {
  const cover = fs.readFileSync(path.join(ASSETS, 'cover.png'));
  const illustration = fs.readFileSync(path.join(ASSETS, 'illustration.png'));
  const zip = new AdmZip();
  zip.addFile('mimetype', Buffer.from('application/epub+zip'));
  zip.addFile(
    'META-INF/container.xml',
    Buffer.from(
      `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles>
</container>`,
    ),
  );
  zip.addFile(
    'OEBPS/content.opf',
    Buffer.from(
      `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="uid" xml:lang="zh-CN">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:identifier id="uid">urn:uuid:6a8e6f40-5d33-4bb0-9d7d-8e72a14b5566</dc:identifier>
    <dc:title>雾港手记</dc:title>
    <dc:creator>沈知白</dc:creator>
    <dc:language>zh-CN</dc:language>
    <dc:publisher>潮汐文艺出版社</dc:publisher>
    <dc:date>2024-11-17</dc:date>
    <dc:description>一座不亮的灯塔，一叠没有寄出的信，和一座在雾里等待了三十年的港口。</dc:description>
    <meta name="cover" content="cover-img"/>
  </metadata>
  <manifest>
    <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
    <item id="cover-img" href="Images/cover.png" media-type="image/png" properties="cover-image"/>
    <item id="illustration" href="Images/illustration.png" media-type="image/png"/>
    <item id="ch1" href="Text/chapter1.xhtml" media-type="application/xhtml+xml"/>
    <item id="ch2" href="Text/chapter2.xhtml" media-type="application/xhtml+xml"/>
  </manifest>
  <spine>
    <itemref idref="ch1"/>
    <itemref idref="ch2"/>
  </spine>
</package>`,
    ),
  );
  zip.addFile(
    'OEBPS/nav.xhtml',
    Buffer.from(
      `<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops">
<head><title>目录</title></head><body>
<nav epub:type="toc" id="toc"><h1>目录</h1><ol>
  <li><a href="Text/chapter1.xhtml">第一章 灯塔</a></li>
  <li><a href="Text/chapter2.xhtml">第二章 潮汐</a></li>
</ol></nav></body></html>`,
    ),
  );
  for (let chapterIndex = 0; chapterIndex < 2; chapterIndex++) {
    const chapter = STORY_CHAPTERS[chapterIndex];
    const title = chapterIndex === 0 ? '第一章 灯塔' : '第二章 潮汐';
    const body = chapter.paragraphs
      .slice(0, 10)
      .map((p, index) =>
        chapterIndex === 0 && index === 0
          ? `<p>${xml(p)}<sup><a href="#note-1" id="ref-1">[1]</a></sup></p>`
          : `<p>${xml(p)}</p>`,
      )
      .join('\n');
    const illustrationTag =
      chapterIndex === 0
        ? '\n<figure><img src="../Images/illustration.png" alt="雾中的港口插画"/><figcaption>雾中的港口</figcaption></figure>\n<p id="note-1" class="footnote"><small>注 1：灯塔的光芒每十二秒扫过一次海面。</small></p>'
        : '';
    const extra =
      chapterIndex === 1
        ? '\n<blockquote><p>“信是写给时间的，只是时间偶尔也会回信。”</p></blockquote><p>他把船票夹回书里，像夹住一枚<em>秋天的叶子</em>。</p>'
        : '';
    zip.addFile(
      `OEBPS/Text/chapter${chapterIndex + 1}.xhtml`,
      Buffer.from(
        `<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml" xml:lang="zh-CN"><head><title>${title}</title><style>p{color:red;font-size:30px}</style><script>alert('xss')</script></head>
<body><h2>${title}</h2>${body}${illustrationTag}${extra}</body></html>`,
      ),
    );
  }
  zip.addFile('OEBPS/Images/cover.png', cover);
  zip.addFile('OEBPS/Images/illustration.png', illustration);
  return zip.toBuffer();
}

/**
 * EPUB with publisher-style inline footnote marker images (the "注" badge),
 * a normal block illustration and cross-document footnotes/backlinks.
 */
export function makeFootnoteEpub(): Buffer {
  const badge = fs.readFileSync(path.join(ASSETS, 'cover.png'));
  const illustration = fs.readFileSync(path.join(ASSETS, 'illustration.png'));
  const zip = new AdmZip();
  zip.addFile('mimetype', Buffer.from('application/epub+zip'));
  zip.addFile(
    'META-INF/container.xml',
    Buffer.from(
      `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles>
</container>`,
    ),
  );
  zip.addFile(
    'OEBPS/content.opf',
    Buffer.from(
      `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="uid" xml:lang="zh-CN">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:identifier id="uid">urn:uuid:8c4e5f10-3a92-4e6d-9d47-124bb0e72a6c</dc:identifier>
    <dc:title>注释排版样章</dc:title>
    <dc:creator>排版测试</dc:creator>
    <dc:language>zh-CN</dc:language>
    <dc:description>验证行内注释图标、整段插图与跨章节脚注的排版。</dc:description>
    <meta name="cover" content="cover-img"/>
  </metadata>
  <manifest>
    <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
    <item id="cover-img" href="Images/cover.png" media-type="image/png" properties="cover-image"/>
    <item id="badge" href="Images/note.png" media-type="image/png"/>
    <item id="illustration" href="Images/illustration.png" media-type="image/png"/>
    <item id="ch1" href="Text/chapter1.xhtml" media-type="application/xhtml+xml"/>
    <item id="ch2" href="Text/chapter2.xhtml" media-type="application/xhtml+xml"/>
    <item id="notes" href="Text/notes.xhtml" media-type="application/xhtml+xml"/>
  </manifest>
  <spine>
    <itemref idref="ch1"/>
    <itemref idref="ch2"/>
    <itemref idref="notes"/>
  </spine>
</package>`,
    ),
  );
  zip.addFile(
    'OEBPS/nav.xhtml',
    Buffer.from(
      `<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops">
<head><title>目录</title></head><body>
<nav epub:type="toc" id="toc"><h1>目录</h1><ol>
  <li><a href="Text/chapter1.xhtml">第一章 行间注释</a></li>
  <li><a href="Text/chapter2.xhtml">第二章 整段插图</a></li>
  <li><a href="Text/notes.xhtml">注释</a></li>
</ol></nav></body></html>`,
    ),
  );
  zip.addFile(
    'OEBPS/Text/chapter1.xhtml',
    Buffer.from(
      `<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><head><title>第一章 行间注释</title></head><body>
<h2>第一章 行间注释</h2>
<p>政治经济学式的解释构成了我们理解中国经济增长道路的主流<a class="noteref" epub:type="noteref" href="notes.xhtml#fn1" id="ref1"><img src="../Images/note.png" alt="注" class="footnote-icon"/></a>，但是中央—地方财政关系的变化也是一个重要的解释因素。这里也有一个同文档脚注<sup><a href="#note-local">[1]</a></sup>。</p>
<p>这是一段带内嵌标记的正文<img src="../Images/note.png" alt="注" width="96" height="96"/>，标记之后文字仍应留在同一行里继续排版。</p>
<p>在包干制下，地方政府逐渐成为了追求地方经济和财政收入增长的利益主体。</p>
<figure><img src="../Images/illustration.png" alt="雾中的港口插画"/><figcaption>整段插图仍应居中显示</figcaption></figure>
<p id="note-local">注 1：同文档脚注内容。</p>
</body></html>`,
    ),
  );
  zip.addFile(
    'OEBPS/Text/chapter2.xhtml',
    Buffer.from(
      `<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml"><head><title>第二章 整段插图</title></head><body>
<h2>第二章 整段插图</h2>
<p>这一章用来确认普通插图、图片段落与行内注释图标互不影响。<img src="../Images/note.png" alt="注"/>句尾依然连续。</p>
<figure><img src="../Images/illustration.png" alt="港口插画"/><figcaption>图一 · 港口</figcaption></figure>
</body></html>`,
    ),
  );
  zip.addFile(
    'OEBPS/Text/notes.xhtml',
    Buffer.from(
      `<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml"><head><title>注释</title></head><body>
<h2>注释</h2>
<p id="fn1">注 1：中央与地方财政关系的变化，是理解乡镇企业兴起的重要线索。<a href="chapter1.xhtml#ref1">↩ 返回正文</a></p>
</body></html>`,
    ),
  );
  zip.addFile('OEBPS/Images/cover.png', badge);
  zip.addFile('OEBPS/Images/note.png', badge);
  zip.addFile('OEBPS/Images/illustration.png', illustration);
  return zip.toBuffer();
}

export const footnoteEpubFixture: FixtureFile = {
  name: '注释排版样章.epub',
  mime: 'application/epub+zip',
  buffer: makeFootnoteEpub(),
  format: 'epub',
  title: '注释排版样章',
  author: '排版测试',
};

export function makeFb2(): Buffer {
  const cover = fs.readFileSync(path.join(ASSETS, 'cover.png'));
  const art = fs.readFileSync(path.join(ASSETS, 'illustration.png'));
  const sections = STORY_CHAPTERS.slice(2, 4)
    .map(
      (chapter, index) => `<section>
        <title><p>${xml(chapter.title)}</p></title>
        ${chapter.paragraphs.slice(0, 7).map((p) => `<p>${xml(p)}</p>`).join('\n')}
        ${index === 0 ? '<image l:href="#art.png" alt="港口插画"/><empty-line/>' : ''}
        <p>他说：<emphasis>灯亮着，人就不会走散。</emphasis></p>
      </section>`,
    )
    .join('\n');
  const xmlDoc = `<?xml version="1.0" encoding="UTF-8"?>
<FictionBook xmlns="http://www.gribuser.ru/xml/fictionbook/2.0" xmlns:l="http://www.w3.org/1999/xlink">
<description><title-info>
  <genre>contemporary</genre><author><first-name>沈</first-name><last-name>知白</last-name></author>
  <book-title>潮汐邮局</book-title><lang>zh-CN</lang>
  <annotation><p>写在雾港边的九个短篇，关于等待、来信与归来。</p></annotation>
  <coverpage><image l:href="#cover.png"/></coverpage>
</title-info><publish-info><publisher>潮汐文艺出版社</publisher><year>2025</year><isbn>978-7-0000-0000-1</isbn></publish-info></description>
<body><title><p>潮汐邮局</p></title>${sections}</body>
<binary id="cover.png" content-type="image/png">${cover.toString('base64')}</binary>
<binary id="art.png" content-type="image/png">${art.toString('base64')}</binary>
</FictionBook>`;
  return Buffer.from(xmlDoc, 'utf8');
}

export function makeHtml(): Buffer {
  const art = fs.readFileSync(path.join(ASSETS, 'illustration.png'));
  const paragraphs = STORY_CHAPTERS[0].paragraphs
    .slice(0, 8)
    .map((p) => `<p>${xml(p)}</p>`)
    .join('\n');
  const html = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="author" content="沈知白"><meta name="description" content="一篇从旧网页里剪下来的海港故事。"><script>window.__evil=1</script><style>body{display:none}</style></head>
<body><nav>站点导航</nav><h1>海边的旧网页</h1>${paragraphs}
<p><img src="data:image/png;base64,${art.toString('base64')}" alt="旧网页里的港口插画"></p>
<p>本文原载于一份已经停刊的电子小报，如今只剩下这一页还留在服务器里。</p>
<footer>Copyright</footer></body></html>`;
  return Buffer.from(html, 'utf8');
}

export function makeMarkdown(): Buffer {
  return Buffer.from(
    `---
title: 山茶文具店随笔
author: 沈知白
description: 几封手写信与一家开在海边的小小文具店。
---

## 第一封信

山茶文具店开在坡道尽头，门口挂着一只黄铜风铃。风从海上来的时候，铃声总是很轻，像有人隔着很远的年月在打招呼。

店主说，写信和寄信是两件不同的事。写信的时候，你面对的是自己；寄出去以后，你要学会面对沉默。

> 纸短情长，落笔时请慢一点。

## 第二封信

有些话适合写在明信片上，让路人都能看见蓝天和邮戳；有些话却只配写进信纸折痕里，等一个懂得慢慢拆开的人。

- 选一张不太厚的纸
- 用蓝黑色的墨水
- 最后记得写上日期

## 第三封信

傍晚关店之前，店主把今天的最后一封信投进街角的邮筒。暮色落在石板路上，邮筒的绿色被夕阳染成一种温暖的深褐。

明天也许不会有人回信，但这并不妨碍今晚把信寄出去。
`,
    'utf8',
  );
}

function pdfEscape(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
}

export function makePdf(): Buffer {
  const pageContents: string[][] = [
    [
      'The Lantern Keeper',
      '',
      'Chapter One - The Fog',
      '',
      'Fog came into the harbor at four in the morning. It swallowed the',
      'far lighthouse first, then climbed the wet stone steps one by one.',
      '',
      'Lin opened the wooden window above the old bookshop. Salt wind',
      'slipped in and turned the pages of a water-stained logbook. On the',
      'last line, in faded blue ink, someone had written: November 17.',
      'Northeast wind. The lighthouse did not light.',
      '',
      'She had grown up in this harbor and never heard of a lighthouse',
      'that stayed dark. Among her grandmother things were a brass key,',
      'a dried camellia and a ticket for a ship called the Seagull.',
    ],
    [
      'Chapter Two - The Tide',
      '',
      'At low tide the old pier shows its ribs of green timber. A narrow',
      'path leads across the rocks to the tower, where gulls circle in',
      'the pale morning light.',
      '',
      'The door opens with the brass key, as if it had been waiting.',
      'One hundred and forty-seven steps spiral upward to the lamp room.',
      'Dust turns slowly in the beam.',
      '',
      'On a blue checked table sits a typewriter with a single sheet:',
      'Every letter posted here is delivered to a night that has not',
      'happened yet. Please write clearly, and sign your name.',
      '',
      'She sits down. Outside, the fog begins to lift.',
      '',
      'Page 2 of 2',
    ],
  ];
  const objects: string[] = [];
  const addObject = (body: string): number => {
    objects.push(body);
    return objects.length;
  };
  addObject('<< /Type /Catalog /Pages 2 0 R >>');
  const pagesId = addObject('PLACEHOLDER');
  const fontId = addObject('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
  const kids: number[] = [];
  pageContents.forEach((lines, pageIndex) => {
    const titleFont = pageIndex === 0 ? 26 : 22;
    const title = lines[0];
    const bodyLines = lines.slice(1);
    const textOps: string[] = [];
    textOps.push('BT', `/F1 ${titleFont} Tf`, '66 760 Td', `(${pdfEscape(title)}) Tj`, 'ET');
    textOps.push('BT', '/F1 11 Tf', '15 TL', '66 716 Td');
    for (const line of bodyLines) {
      textOps.push(line.length ? `(${pdfEscape(line)}) Tj T*` : 'T*');
    }
    textOps.push('ET');
    textOps.push('BT /F1 9 Tf 66 46 Td (GoRead PDF fixture - The Lantern Keeper) Tj ET');
    textOps.push('BT /F1 9 Tf 508 46 Td (Page ' + (pageIndex + 1) + ' of ' + pageContents.length + ') Tj ET');
    const stream = textOps.join('\n');
    const contentId = addObject(`<< /Length ${Buffer.byteLength(stream, 'latin1')} >>\nstream\n${stream}\nendstream`);
    const pageId = addObject(
      `<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 ${fontId} 0 R >> >> /Contents ${contentId} 0 R >>`,
    );
    kids.push(pageId);
  });
  objects[pagesId - 1] = `<< /Type /Pages /Kids [${kids.map((id) => `${id} 0 R`).join(' ')}] /Count ${kids.length} >>`;

  const chunks: Buffer[] = [];
  let offset = 0;
  const push = (value: string | Buffer) => {
    const buffer = typeof value === 'string' ? Buffer.from(value, 'latin1') : value;
    chunks.push(buffer);
    offset += buffer.length;
  };
  push(Buffer.from([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34, 0x0a, 0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]));
  const offsets: number[] = [];
  objects.forEach((body, index) => {
    offsets.push(offset);
    push(`${index + 1} 0 obj\n${body}\nendobj\n`);
  });
  const xrefOffset = offset;
  push(`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`);
  for (const entryOffset of offsets) push(`${String(entryOffset).padStart(10, '0')} 00000 n \n`);
  push(`trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`);
  return Buffer.concat(chunks);
}

export const fixtureFiles: FixtureFile[] = [
  { name: '《雾港来信》作者：林见秋.txt', mime: 'text/plain', buffer: makeTxt(), format: 'txt', title: '雾港来信', author: '林见秋' },
  { name: '雾港手记.epub', mime: 'application/epub+zip', buffer: makeEpub(), format: 'epub', title: '雾港手记', author: '沈知白' },
  { name: '潮汐邮局.fb2', mime: 'application/x-fictionbook+xml', buffer: makeFb2(), format: 'fb2', title: '潮汐邮局', author: '沈知白' },
  { name: '旧网页故事.html', mime: 'text/html', buffer: makeHtml(), format: 'html', title: '海边的旧网页', author: '沈知白' },
  { name: '山茶文具店随笔.md', mime: 'text/markdown', buffer: makeMarkdown(), format: 'md', title: '山茶文具店随笔', author: '沈知白' },
  { name: 'The Lantern Keeper.pdf', mime: 'application/pdf', buffer: makePdf(), format: 'pdf', title: 'The Lantern Keeper' },
  { name: '远山.txt', mime: 'text/plain', buffer: makeGb18030Txt(), format: 'txt', title: '远山' },
  { name: 'Alices-Adventures.mobi', mime: 'application/x-mobipocket-ebook', buffer: fs.readFileSync(path.resolve('tests/fixtures/alice.mobi')), format: 'mobi', title: "Alice's Adventures in Wonderland", author: 'Lewis Carroll' },
];

export function fixtureByFormat(format: string): FixtureFile {
  const found = fixtureFiles.find((file) => file.format === format);
  if (!found) throw new Error(`No fixture for ${format}`);
  return found;
}
