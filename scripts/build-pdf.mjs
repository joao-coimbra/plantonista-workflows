import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { ROOT } from './lib/compose.mjs';

export const SOURCE = path.join(ROOT, 'docs/parte-teorica.html');
export const OUTPUT = path.join(ROOT, 'docs/Observabilidade-Plantonista-Workflows.pdf');
const MAX_PASSES = 4;

const plain = (html) => html.replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
const key = (text) => text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();

/** Títulos que entram no sumário. Resumo e sumário têm a classe `pre` e ficam fora. */
export function headingsOf(html) {
  return [...html.matchAll(/<h([12])(?: class="([^"]*)")?>([\s\S]*?)<\/h\1>/g)]
    .filter(([, , classes = '']) => !classes.split(' ').includes('pre'))
    .map(([, level, , title]) => ({ level: Number(level), title: plain(title) }));
}

/** Preenche o sumário com a página em que cada título foi encontrado. */
export function fillSummary(html, pages) {
  const items = headingsOf(html).map(({ level, title }) => {
    // No sumário, a linha termina com o número da página, então só o título de verdade é igual.
    const page = pages.findIndex((lines) => lines.includes(key(title))) + 1;
    if (!page) throw new Error(`Título não encontrado no PDF: ${title}`);
    return `<li class="nivel-${level}"><span>${title}</span><span class="pontos"></span><span class="pagina">${page}</span></li>`;
  });
  return html.replace(/(<ol id="sumario">)[\s\S]*?(<\/ol>)/, (_, open, close) => `${open}${items.join('')}${close}`);
}

/** O sumário preenchido pode empurrar o texto, então mede de novo até os números não mudarem. */
export function settle(html, measure) {
  let current = html;
  for (let pass = 0; pass < MAX_PASSES; pass++) {
    const next = fillSummary(html, measure(current));
    if (next === current) return current;
    current = next;
  }
  throw new Error(`O sumário não estabilizou em ${MAX_PASSES} passagens.`);
}

export function hasPdftotext() {
  // Algumas versões saem com código diferente de zero no `-v`, então só importa se o programa existe.
  return spawnSync('pdftotext', ['-v'], { stdio: 'ignore' }).error === undefined;
}

/** Linhas de cada página, sem acento, para comparar títulos. */
export function pagesOf(pdf) {
  const text = execFileSync('pdftotext', ['-layout', '-enc', 'UTF-8', pdf, '-'], { encoding: 'utf8' });
  return text.split('\f').slice(0, -1).map((page) => page.split('\n').map(key).filter(Boolean));
}

function findBrowser() {
  const { ProgramFiles, 'ProgramFiles(x86)': x86, LOCALAPPDATA } = process.env;
  const found = [
    process.env.CHROME_PATH,
    ...[ProgramFiles, x86, LOCALAPPDATA].filter(Boolean).flatMap((dir) => [path.join(dir, 'Google/Chrome/Application/chrome.exe'), path.join(dir, 'Microsoft/Edge/Application/msedge.exe')]),
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium',
  ].find((file) => file && fs.existsSync(file));
  if (!found) throw new Error('Chrome ou Edge não encontrado. Informe o caminho em CHROME_PATH.');
  return found;
}

function build() {
  if (!hasPdftotext()) throw new Error('Falta o pdftotext, do pacote Poppler. Ele também vem com o Git para Windows.');
  const browser = findBrowser();
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'plantonista-pdf-'));
  const page = path.join(work, 'page.html');
  const pdf = path.join(work, 'page.pdf');
  // As imagens do documento são relativas a docs/.
  const base = `<head><base href="${pathToFileURL(path.join(ROOT, 'docs'))}/">`;
  const render = (html) => {
    fs.writeFileSync(page, html.replace('<head>', () => base));
    fs.rmSync(pdf, { force: true });
    execFileSync(browser, ['--headless', '--disable-gpu', `--user-data-dir=${path.join(work, 'profile')}`, '--no-pdf-header-footer', `--print-to-pdf=${pdf}`, pathToFileURL(page).href], { stdio: 'ignore', timeout: 60_000 });
    return pagesOf(pdf);
  };
  try {
    settle(fs.readFileSync(SOURCE, 'utf8'), render);
    fs.copyFileSync(pdf, OUTPUT);
    return pagesOf(OUTPUT).length;
  } finally {
    fs.rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
  }
}

if (import.meta.main) {
  try {
    console.log(`${path.relative(ROOT, OUTPUT)}: ${build()} páginas`);
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}
