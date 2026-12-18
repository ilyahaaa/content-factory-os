import type { Copy } from './workflow';

export default function CopyPreview({ copy, russian }: { copy: Copy; russian?: boolean }) {
  const entries = copy.body.split(/\n\s*\n/).map(entry => entry.trim()).filter(Boolean);
  const structured = copy.format === 'Carousel' || copy.format === 'Reels storyboard';
  const label = copy.format === 'Carousel' ? (russian ? 'Слайд' : 'Slide') : (russian ? 'Сцена' : 'Scene');
  const heading = copy.format === 'Carousel' ? 'Instagram carousel copy' : copy.format === 'Reels storyboard' ? 'Reels script and storyboard' : copy.format;
  return <section className="copy-preview" aria-labelledby="preview-heading">
    <h3 id="preview-heading">{russian ? 'Предпросмотр' : heading + ' preview'}</h3>
    <strong>{copy.title}</strong>
    {!copy.body.trim() ? <p>{russian ? 'Пока нет текста.' : 'Draft copy will appear here.'}</p> : structured ?
      <ol>{entries.map((entry, index) => <li key={index}><strong>{label} {index + 1}</strong><div>{entry}</div></li>)}</ol> :
      <p>{copy.body}</p>}
  </section>;
}
