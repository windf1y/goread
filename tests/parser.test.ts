import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { BookFormat } from '../shared/types';
import { parseBookFile, ParserError } from '../server/parser/index';
import { decodeTextBuffer, sanitizeChapterHtml } from '../server/parser/utils';
import {
  makeEpub,
  makeFb2,
  makeGb18030Txt,
  makeHtml,
  makeMarkdown,
  makePdf,
  makeShortUtf16Txt,
  makeTxt,
  storyChapters,
} from './fixtures';

const tempDirs: string[] = [];

afterEach(() => {
  for (const dir of tempDirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

function scratch() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'goread-parser-'));
  tempDirs.push(dir);
  return dir;
}

async function parseBuffer(
  buffer: Buffer,
  format: BookFormat,
  originalName: string,
) {
  const dir = scratch();
  const tmpPath = path.join(dir, `upload-${Math.random().toString(16).slice(2)}.upload`);
  fs.writeFileSync(tmpPath, buffer);
  const bookId = '11111111-1111-4111-8111-111111111111';
  const assetsDir = path.join(dir, 'assets', bookId);
  const parsed = await parseBookFile({ tmpPath, format, originalName, bookId, assetsDir });
  return { parsed, assetsDir, dir };
}

describe('TXT parser', () => {
  it('splits Chinese chapter headings, extracts filename metadata and counts words', async () => {
    const { parsed, assetsDir } = await parseBuffer(makeTxt(), 'txt', '《雾港来信》作者：林见秋.txt');
    expect(parsed.title).toBe('雾港来信');
    expect(parsed.author).toBe('林见秋');
    expect(parsed.chapters).toHaveLength(5);
    expect(parsed.chapters.map((c) => c.title)).toEqual(storyChapters().map((c) => c.title));
    expect(parsed.chapters[0].text).toContain('雾是在凌晨四点漫进港口的');
    expect(parsed.chapters[0].text).not.toContain('第一章 雾从海上来');
    expect(parsed.chapters[0].html.startsWith('<p>')).toBe(true);
    expect(parsed.chapters[0].html).toContain('凌晨四点');
    expect(parsed.chapters.reduce((sum, c) => sum + c.wordCount, 0)).toBeGreaterThan(3000);
    expect(fs.existsSync(assetsDir)).toBe(false);
  });

  it('decodes GB18030 and UTF-16 text correctly', async () => {
    const gb = decodeTextBuffer(makeGb18030Txt());
    expect(gb.encoding).toBe('gb18030');
    expect(gb.text).toContain('青石镇的春天');
    const { parsed } = await parseBuffer(makeGb18030Txt(), 'txt', '远山.txt');
    expect(parsed.title).toBe('远山');
    expect(parsed.chapters.map((c) => c.title)).toEqual(['第一章 远山', '第二章 归人']);
    expect(parsed.chapters[1].text).toContain('信封上的字迹已经被雨水晕开');

    const utf16 = decodeTextBuffer(makeShortUtf16Txt());
    expect(utf16.encoding).toBe('utf-16le');
    expect(utf16.text).toContain('A Quiet Morning');
    const { parsed: parsed16 } = await parseBuffer(makeShortUtf16Txt(), 'txt', 'Quiet Morning.txt');
    expect(parsed16.chapters).toHaveLength(2);
    expect(parsed16.chapters[0].text).toContain('kettle sang softly');
  });

  it('falls back to a single chapter or fixed chunks when there are no chapter headings', async () => {
    const short = await parseBuffer(
      Buffer.from('这是一个没有章节标题的短篇故事。\n\n它在第二段继续讲下去，直到结尾。', 'utf8'),
      'txt',
      '短篇.txt',
    );
    expect(short.parsed.chapters).toHaveLength(1);
    expect(short.parsed.chapters[0].title).toBe('正文');
    expect(short.parsed.title).toBe('短篇');

    const longLine = `${'长夜漫漫，故事仍在继续。'.repeat(45)}`;
    const long = await parseBuffer(Buffer.from(Array(60).fill(longLine).join('\n\n'), 'utf8'), 'txt', '长篇.txt');
    expect(long.parsed.chapters.length).toBeGreaterThan(1);
    expect(long.parsed.chapters[0].title).toMatch(/^第 1 节$/);
  });

  it('rejects empty files', async () => {
    await expect(parseBuffer(Buffer.from('   \n\n', 'utf8'), 'txt', '空.txt')).rejects.toMatchObject({
      code: 'EMPTY_BOOK',
    });
  });
});

describe('EPUB parser', () => {
  it('extracts metadata, cover, ordered chapters and inline images safely', async () => {
    const { parsed, assetsDir } = await parseBuffer(makeEpub(), 'epub', '雾港手记.epub');
    expect(parsed.title).toBe('雾港手记');
    expect(parsed.author).toBe('沈知白');
    expect(parsed.publisher).toBe('潮汐文艺出版社');
    expect(parsed.language).toBe('zh-CN');
    expect(parsed.pubDate).toBe('2024-11-17');
    expect(parsed.description).toContain('一座不亮的灯塔');
    expect(parsed.cover?.ext).toBe('png');
    expect(parsed.cover?.data.subarray(1, 4).toString('ascii')).toBe('PNG');
    expect(parsed.chapters.map((c) => c.title)).toEqual(['第一章 灯塔', '第二章 潮汐']);

    const first = parsed.chapters[0];
    expect(first.html).not.toContain('<script');
    expect(first.html).not.toContain('alert(');
    expect(first.html).not.toContain('color:red');
    expect(first.html).not.toContain('<h2');
    expect(first.html).toContain('<figure>');
    expect(first.html).toMatch(/<img[^>]+src="\/api\/assets\/11111111-1111-4111-8111-111111111111\/[^"]+\.png"/);
    expect(first.text).toContain('雾是在凌晨四点漫进港口的');
    expect(first.text).not.toContain('第一章 灯塔');
    const files = fs.readdirSync(assetsDir);
    expect(files).toHaveLength(1);
    expect(files[0].endsWith('.png')).toBe(true);

    const second = parsed.chapters[1];
    expect(second.html).toContain('<blockquote>');
    expect(second.html).toContain('<em>');
    expect(second.text).toContain('信是写给时间的');
  });

  it('rejects corrupt archives with a friendly parser error', async () => {
    await expect(parseBuffer(Buffer.from('not a zip file'), 'epub', 'broken.epub')).rejects.toBeInstanceOf(ParserError);
    const zipWithoutContainer = new (await import('adm-zip')).default();
    zipWithoutContainer.addFile('hello.txt', Buffer.from('hi'));
    await expect(
      parseBuffer(zipWithoutContainer.toBuffer(), 'epub', 'plain.epub'),
    ).rejects.toMatchObject({ code: 'INVALID_EPUB' });
  });
});

describe('FB2, HTML, Markdown and PDF parsers', () => {
  it('parses FB2 metadata, sections, cover and embedded images', async () => {
    const { parsed, assetsDir } = await parseBuffer(makeFb2(), 'fb2', '潮汐邮局.fb2');
    expect(parsed.title).toBe('潮汐邮局');
    expect(parsed.author).toBe('沈知白');
    expect(parsed.publisher).toBe('潮汐文艺出版社');
    expect(parsed.isbn).toBe('978-7-0000-0000-1');
    expect(parsed.description).toContain('九个短篇');
    expect(parsed.cover?.ext).toBe('png');
    expect(parsed.chapters.map((c) => c.title)).toEqual(['第三章 潮汐邮局', '第四章 未寄出的信']);
    expect(parsed.chapters[0].html).toMatch(/<img[^>]+src="\/api\/assets\/11111111-1111-4111-8111-111111111111\/[^"]+"/);
    expect(parsed.chapters[0].html).toContain('<em>灯亮着，人就不会走散。</em>');
    expect(fs.readdirSync(assetsDir).length).toBe(1);
  });

  it('sanitizes single-file HTML, keeps remote-free embedded images and strips chrome', async () => {
    const { parsed, assetsDir } = await parseBuffer(makeHtml(), 'html', '旧网页故事.html');
    expect(parsed.title).toBe('海边的旧网页');
    expect(parsed.author).toBe('沈知白');
    expect(parsed.description).toBe('一篇从旧网页里剪下来的海港故事。');
    expect(parsed.chapters).toHaveLength(1);
    const html = parsed.chapters[0].html;
    expect(html).not.toContain('<script');
    expect(html).not.toContain('站点导航');
    expect(html).not.toContain('Copyright');
    expect(html).not.toContain('<h1');
    expect(html).toContain('凌晨四点');
    expect(html).toMatch(/<img[^>]+src="\/api\/assets\/11111111-1111-4111-8111-111111111111\/[^"]+\.png"/);
    expect(html).not.toContain('data:image/png');
    expect(fs.readdirSync(assetsDir).length).toBe(1);
  });

  it('renders Markdown with front matter and splits sections by headings', async () => {
    const { parsed } = await parseBuffer(makeMarkdown(), 'md', '山茶文具店随笔.md');
    expect(parsed.title).toBe('山茶文具店随笔');
    expect(parsed.author).toBe('沈知白');
    expect(parsed.description).toBe('几封手写信与一家开在海边的小小文具店。');
    expect(parsed.chapters.map((c) => c.title)).toEqual(['第一封信', '第二封信', '第三封信']);
    expect(parsed.chapters[0].html).toContain('<blockquote>');
    expect(parsed.chapters[1].html).toContain('<ul>');
    expect(parsed.chapters[1].html).toContain('<li>');
    expect(parsed.chapters[2].text).toContain('把信寄出去');
  });

  it('validates PDF signatures and leaves rendering to the client', async () => {
    const { parsed } = await parseBuffer(makePdf(), 'pdf', 'The Lantern Keeper.pdf');
    expect(parsed.title).toBe('The Lantern Keeper');
    expect(parsed.chapters).toHaveLength(0);
    await expect(
      parseBuffer(Buffer.from('this is not a pdf'), 'pdf', 'broken.pdf'),
    ).rejects.toMatchObject({ code: 'INVALID_PDF' });
  });
});

describe('MOBI/KF8 parser', () => {
  it('parses a real public-domain MOBI file into chapters and metadata', async () => {
    const mobi = fs.readFileSync(path.resolve('tests/fixtures/alice.mobi'));
    const { parsed, assetsDir } = await parseBuffer(mobi, 'mobi', 'alice.mobi');
    expect(parsed.title).toContain("Alice's Adventures in Wonderland");
    expect(parsed.author).toContain('Lewis Carroll');
    expect(parsed.chapters.length).toBeGreaterThanOrEqual(10);
    expect(parsed.chapters.map((c) => c.text).join('\n')).toContain('Down the Rabbit-Hole');
    expect(parsed.chapters.reduce((sum, c) => sum + c.wordCount, 0)).toBeGreaterThan(20000);
    expect(parsed.chapters.some((c) => /\/api\/assets\/11111111-1111-4111-8111-111111111111\//.test(c.html))).toBe(true);
    expect(fs.readdirSync(assetsDir).length).toBeGreaterThan(0);
    for (const chapter of parsed.chapters) {
      expect(chapter.html).not.toContain('<script');
      expect(chapter.html).not.toContain('file:///');
      expect(chapter.html).not.toMatch(/[A-Za-z]:\\/);
    }
  });
});

describe('HTML sanitization helpers', () => {
  it('drops missing/untrusted attributes rather than emitting boolean URLs', () => {
    const output = sanitizeChapterHtml(
      '<p>hello <img alt="x"><a name="anchor">anchor</a><a href="https://example.com" onclick="evil()">out</a><img src="javascript:alert(1)" onerror="x"><script>alert(1)</script></p>',
    );
    expect(output).toContain('<img alt="x" loading="lazy" decoding="async" />');
    expect(output).toContain('<a name="anchor">anchor</a>');
    expect(output).not.toMatch(/<img[^>]+src(?=[\s/>])/);
    expect(output).not.toContain('javascript:');
    expect(output).not.toContain('onclick');
    expect(output).not.toContain('<script');
    expect(output).toContain('target="_blank"');
    expect(output).toContain('rel="noopener noreferrer nofollow"');
  });
});
