import fs from 'node:fs';
import path from 'node:path';

const rootDir = process.cwd();
const distDir = path.join(rootDir, 'dist');
const distIndexPath = path.join(distDir, 'index.html');

if (!fs.existsSync(distIndexPath)) {
  throw new Error('dist/index.html not found. Run "npm run build" first.');
}

const distHtml = fs.readFileSync(distIndexPath, 'utf8');
const cssMatch = distHtml.match(/<link\s+rel="stylesheet"[^>]*href="([^"]+)"[^>]*>/i);
const jsMatch = distHtml.match(/<script\s+type="module"[^>]*src="([^"]+)"[^>]*><\/script>/i);

if (!cssMatch || !jsMatch) {
  throw new Error('Could not locate built CSS or JS bundle tags inside dist/index.html.');
}

const cssFile = path.join(distDir, cssMatch[1].replace(/^\//, ''));
const jsFile = path.join(distDir, jsMatch[1].replace(/^\//, ''));

const cssContent = fs.readFileSync(cssFile, 'utf8').replace(/<\/style/gi, '<\\/style');
let jsContent = fs.readFileSync(jsFile, 'utf8');

const heroImgRel = '/src/assets/images/hero_marketplace_1798022711670.jpg';
const heroImgPath = path.join(distDir, heroImgRel.replace(/^\//, ''));
if (fs.existsSync(heroImgPath)) {
  const heroDataUri = `data:image/jpeg;base64,${fs.readFileSync(heroImgPath).toString('base64')}`;
  jsContent = jsContent.split(heroImgRel).join(heroDataUri);
}

const jsBase64 = Buffer.from(jsContent, 'utf8').toString('base64');

const standaloneHtml = distHtml
  .replace(
    cssMatch[0],
    `<style>${cssContent}</style>\n    <script>window.__APPNOVA_API_BASE__ = window.__APPNOVA_API_BASE__ || "";</script>`,
  )
  .replace(
    jsMatch[0],
    `<script type="module" src="data:text/javascript;base64,${jsBase64}"></script>`,
  );

const rootOutPath = path.join(rootDir, 'appnova-netlify.html');
fs.writeFileSync(rootOutPath, standaloneHtml, 'utf8');
console.log(
  `Created standalone Netlify HTML file: ${rootOutPath} (${(Buffer.byteLength(standaloneHtml) / 1024).toFixed(1)} KB)`,
);
