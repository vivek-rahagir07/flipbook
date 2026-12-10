// Pure-JS PDF 1.4 generator for a 8-page sample book so users can test immediately.

function escapePdfText(str) {
  return str.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
}

function buildPageStream(commands) {
  return commands.join('\n');
}

function wrapText(text, maxChars) {
  const words = text.split(/\s+/);
  const lines = [];
  let current = '';
  for (const word of words) {
    if (!current) {
      current = word;
    } else if (current.length + 1 + word.length <= maxChars) {
      current += ' ' + word;
    } else {
      lines.push(current);
      current = word;
    }
  }
  if (current) lines.push(current);
  return lines;
}

export function createSampleBookPdfBuffer() {
  const width = 432; // 6 inches (classic trade paperback 6x9)
  const height = 648; // 9 inches

  const pagesData = [
    {
      bg: [0.11, 0.10, 0.09],
      accent: [0.76, 0.36, 0.22],
      ink: [0.96, 0.94, 0.89],
      muted: [0.70, 0.66, 0.59],
      type: 'cover',
      kicker: 'FOLIO PRESS  |  SPECIMEN EDITION',
      title: 'The Architecture',
      title2: 'of the Turned Page',
      subtitle: 'Notes on Typography, Margins, and Tactile Reading',
      author: 'Edited by Folio Studio',
    },
    {
      bg: [0.97, 0.95, 0.91],
      accent: [0.72, 0.32, 0.18],
      ink: [0.12, 0.11, 0.10],
      muted: [0.46, 0.43, 0.39],
      type: 'toc',
      heading: 'Contents',
      items: [
        ['I.', 'The Codex & The Hand', '3'],
        ['II.', 'Proportion of the Page', '4'],
        ['III.', 'Rhythm of Spreads', '5'],
        ['IV.', 'Ink, Paper & Light', '6'],
        ['V.', 'Digital Permanence', '7'],
        ['VI.', 'Colophon', '8'],
      ],
    },
    {
      bg: [0.97, 0.95, 0.91],
      accent: [0.72, 0.32, 0.18],
      ink: [0.12, 0.11, 0.10],
      muted: [0.46, 0.43, 0.39],
      type: 'chapter',
      chapter: 'CHAPTER I',
      title: 'The Codex & The Hand',
      pageNum: '3',
      paragraphs: [
        'Long before screens illuminated our desks, the bound codex solved a profound human problem: how to hold an entire architecture of thought in two hands and traverse it at the speed of curiosity.',
        'Unlike a scroll, which reveals only a continuous ribbon of text, a book divides memory into spatial coordinates. You remember not only what a passage said, but whether it rested near the top of a left-hand page or the quiet corner of a right-hand margin.',
        'When a reader turns a leaf, the eye anticipates structure. The physical motion creates a pause—a subtle breath between one idea and the next.',
      ],
    },
    {
      bg: [0.97, 0.95, 0.91],
      accent: [0.72, 0.32, 0.18],
      ink: [0.12, 0.11, 0.10],
      muted: [0.46, 0.43, 0.39],
      type: 'chapter',
      chapter: 'CHAPTER II',
      title: 'Proportion of the Page',
      pageNum: '4',
      paragraphs: [
        'Renaissance bookmakers understood that beauty on a page is rarely accidental. Classic canon proportions—often built around a 2:3 ratio—leave generous outer and lower margins so thumbs never obscure a single letter.',
        'White space is not empty territory. It is the silent frame that gives lines of type room to breathe and invites the reader to linger.',
        'In a two-page spread, the inner gutter binds the pair together into one unified canvas, balancing weight across the central spine.',
      ],
    },
    {
      bg: [0.97, 0.95, 0.91],
      accent: [0.72, 0.32, 0.18],
      ink: [0.12, 0.11, 0.10],
      muted: [0.46, 0.43, 0.39],
      type: 'chapter',
      chapter: 'CHAPTER III',
      title: 'Rhythm of Spreads',
      pageNum: '5',
      paragraphs: [
        'Every spread establishes a dialogue between left and right. Verso holds what we have just absorbed; recto promises what comes next.',
        'Pacing emerges from variation: a dense column of prose followed by an airy chapter opener, a crisp diagram paired with calm commentary.',
        'Even in digital flipbooks, preserving the spread honours that centuries-old choreography of attention.',
      ],
    },
    {
      bg: [0.97, 0.95, 0.91],
      accent: [0.72, 0.32, 0.18],
      ink: [0.12, 0.11, 0.10],
      muted: [0.46, 0.43, 0.39],
      type: 'chapter',
      chapter: 'CHAPTER IV',
      title: 'Ink, Paper & Light',
      pageNum: '6',
      paragraphs: [
        'Warm uncoated paper softens contrast just enough to keep eyes relaxed across hours of reading. Harsh pure white glares; gentle cream welcomes.',
        'Subtle shadows along the spine anchor the viewer, reminding us that documents are objects with weight, texture, and presence.',
        'Good design recedes until only the voice of the author remains.',
      ],
    },
    {
      bg: [0.97, 0.95, 0.91],
      accent: [0.72, 0.32, 0.18],
      ink: [0.12, 0.11, 0.10],
      muted: [0.46, 0.43, 0.39],
      type: 'chapter',
      chapter: 'CHAPTER V',
      title: 'Digital Permanence',
      pageNum: '7',
      paragraphs: [
        'Sharing a PDF as a bare file attachment forces every recipient into a vertical scroll bar. Turning that same manuscript into an exportable flipbook restores its intended cadence.',
        'With a single shareable link, readers open directly into a cover, turn pages smoothly across spreads, jump via contents, and read cleanly on any display.',
        'Form and portability meet without compromise.',
      ],
    },
    {
      bg: [0.15, 0.14, 0.13],
      accent: [0.76, 0.36, 0.22],
      ink: [0.95, 0.93, 0.88],
      muted: [0.68, 0.64, 0.58],
      type: 'colophon',
      heading: 'COLOPHON',
      body: [
        'This specimen edition was generated directly by Folio Flipbook Studio as an interactive 8-page sample book.',
        'Upload your own manuscript, zine, catalogue, portfolio, or textbook PDF to receive a dedicated exportable flipbook link.',
      ],
      footer: 'FOLIO STUDIO  •  6 x 9 INCH SPECIMEN',
    },
  ];

  const pageStreams = pagesData.map((p) => {
    const cmds = [];
    // Background fill
    cmds.push(`${p.bg[0]} ${p.bg[1]} ${p.bg[2]} rg`);
    cmds.push(`0 0 ${width} ${height} re f`);

    if (p.type === 'cover') {
      // Border frame
      cmds.push(`${p.accent[0]} ${p.accent[1]} ${p.accent[2]} RG`);
      cmds.push(`1.2 w`);
      cmds.push(`36 36 ${width - 72} ${height - 72} re S`);

      // Decorative accent bar
      cmds.push(`${p.accent[0]} ${p.accent[1]} ${p.accent[2]} rg`);
      cmds.push(`56 472 64 3 re f`);

      // Kicker
      cmds.push(`BT /F2 9 Tf ${p.muted[0]} ${p.muted[1]} ${p.muted[2]} rg 56 540 Td (${escapePdfText(p.kicker)}) Tj ET`);
      // Title
      cmds.push(`BT /F1 30 Tf ${p.ink[0]} ${p.ink[1]} ${p.ink[2]} rg 56 426 Td (${escapePdfText(p.title)}) Tj ET`);
      cmds.push(`BT /F1 30 Tf ${p.ink[0]} ${p.ink[1]} ${p.ink[2]} rg 56 390 Td (${escapePdfText(p.title2)}) Tj ET`);
      // Subtitle
      cmds.push(`BT /F1 13 Tf ${p.muted[0]} ${p.muted[1]} ${p.muted[2]} rg 56 340 Td (${escapePdfText(p.subtitle)}) Tj ET`);
      // Author
      cmds.push(`BT /F2 10 Tf ${p.ink[0]} ${p.ink[1]} ${p.ink[2]} rg 56 84 Td (${escapePdfText(p.author)}) Tj ET`);
    } else if (p.type === 'toc') {
      cmds.push(`BT /F1 24 Tf ${p.ink[0]} ${p.ink[1]} ${p.ink[2]} rg 56 548 Td (${escapePdfText(p.heading)}) Tj ET`);
      cmds.push(`${p.accent[0]} ${p.accent[1]} ${p.accent[2]} rg 56 530 42 2 re f`);

      let y = 468;
      for (const [num, title, pg] of p.items) {
        cmds.push(`BT /F2 11 Tf ${p.accent[0]} ${p.accent[1]} ${p.accent[2]} rg 56 ${y} Td (${escapePdfText(num)}) Tj ET`);
        cmds.push(`BT /F1 13 Tf ${p.ink[0]} ${p.ink[1]} ${p.ink[2]} rg 92 ${y} Td (${escapePdfText(title)}) Tj ET`);
        cmds.push(`BT /F2 11 Tf ${p.muted[0]} ${p.muted[1]} ${p.muted[2]} rg 360 ${y} Td (${escapePdfText(pg)}) Tj ET`);
        cmds.push(`0.86 0.83 0.77 RG 0.5 w 56 ${y - 14} m 376 ${y - 14} l S`);
        y -= 48;
      }
      cmds.push(`BT /F2 9 Tf ${p.muted[0]} ${p.muted[1]} ${p.muted[2]} rg 210 44 Td (2) Tj ET`);
    } else if (p.type === 'chapter') {
      cmds.push(`BT /F2 9 Tf ${p.accent[0]} ${p.accent[1]} ${p.accent[2]} rg 56 566 Td (${escapePdfText(p.chapter)}) Tj ET`);
      cmds.push(`BT /F1 22 Tf ${p.ink[0]} ${p.ink[1]} ${p.ink[2]} rg 56 532 Td (${escapePdfText(p.title)}) Tj ET`);
      cmds.push(`0.84 0.80 0.74 RG 0.7 w 56 512 m 376 512 l S`);

      let y = 472;
      for (const para of p.paragraphs) {
        const lines = wrapText(para, 50);
        for (const line of lines) {
          cmds.push(`BT /F1 12 Tf ${p.ink[0]} ${p.ink[1]} ${p.ink[2]} rg 56 ${y} Td (${escapePdfText(line)}) Tj ET`);
          y -= 19;
        }
        y -= 14;
      }
      cmds.push(`BT /F2 9 Tf ${p.muted[0]} ${p.muted[1]} ${p.muted[2]} rg 212 44 Td (${escapePdfText(p.pageNum)}) Tj ET`);
    } else if (p.type === 'colophon') {
      cmds.push(`${p.accent[0]} ${p.accent[1]} ${p.accent[2]} RG 1 w 36 36 ${width - 72} ${height - 72} re S`);
      cmds.push(`BT /F2 11 Tf ${p.accent[0]} ${p.accent[1]} ${p.accent[2]} rg 56 520 Td (${escapePdfText(p.heading)}) Tj ET`);
      let y = 474;
      for (const para of p.body) {
        const lines = wrapText(para, 46);
        for (const line of lines) {
          cmds.push(`BT /F1 12 Tf ${p.ink[0]} ${p.ink[1]} ${p.ink[2]} rg 56 ${y} Td (${escapePdfText(line)}) Tj ET`);
          y -= 20;
        }
        y -= 16;
      }
      cmds.push(`BT /F2 9 Tf ${p.muted[0]} ${p.muted[1]} ${p.muted[2]} rg 56 76 Td (${escapePdfText(p.footer)}) Tj ET`);
    }

    return buildPageStream(cmds);
  });

  // Assemble PDF objects
  // 1: Catalog, 2: Pages, 3: Font F1 (Times-Roman), 4: Font F2 (Helvetica)
  // Then for each page i: Page object (5 + 2*i), Content stream (6 + 2*i)
  const objects = [];
  const pageObjIds = pagesData.map((_, i) => 5 + i * 2);

  objects.push(`1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n`);
  objects.push(`2 0 obj\n<< /Type /Pages /Kids [${pageObjIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pagesData.length} >>\nendobj\n`);
  objects.push(`3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Times-Roman >>\nendobj\n`);
  objects.push(`4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n`);

  pageStreams.forEach((stream, i) => {
    const pageId = 5 + i * 2;
    const contentId = 6 + i * 2;
    objects.push(
      `${pageId} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${width} ${height}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${contentId} 0 R >>\nendobj\n`
    );
    const len = Buffer.byteLength(stream, 'utf8');
    objects.push(
      `${contentId} 0 obj\n<< /Length ${len} >>\nstream\n${stream}\nendstream\nendobj\n`
    );
  });

  let pdf = '%PDF-1.4\n';
  const offsets = [0];
  for (const obj of objects) {
    offsets.push(Buffer.byteLength(pdf, 'utf8'));
    pdf += obj;
  }

  const xrefOffset = Buffer.byteLength(pdf, 'utf8');
  const totalObjs = objects.length + 1;
  pdf += `xref\n0 ${totalObjs}\n`;
  pdf += `0000000000 65535 f \n`;
  for (let i = 1; i < offsets.length; i++) {
    pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${totalObjs} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;

  return Buffer.from(pdf, 'utf8');
}
