import { carouselPng, carouselSlides, visualOptions } from '../../../lib/production/carousel';
import { stageRepository } from '../../../lib/stage/repository';
import { stageSession } from '../../../lib/stage/session';
import { isUuid } from '../../../lib/stage/validation';

export async function GET(request: Request) {
  const query = new URL(request.url).searchParams;
  const tenant = query.get('tenant');
  const project = query.get('project');
  const id = query.get('publication');
  const revision = query.get('revision') ?? '';
  const slide = query.get('slide') ?? '';
  const options = visualOptions(query.get('size'), query.get('theme'), query.get('preview'));
  if (!options || !isUuid(tenant) || !isUuid(project) || !isUuid(id) || !/^[1-9]\d{0,9}$/.test(revision) ||
      !/^(0|[1-9]\d?)$/.test(slide)) return new Response(null, { status: 400 });

  const session = await stageSession();
  if (session.status !== 'ready') return new Response(null, { status: 404 });
  try {
    const { selected, brand } = await stageRepository(session.client, session.userId).workspace({ tenant, project }, id);
    if (!selected || selected.revision !== Number(revision) || selected.format !== 'Carousel') {
      return new Response(null, { status: 404 });
    }
    const slides = carouselSlides(selected.title, selected.body);
    return (slides && carouselPng(slides, Number(slide), { ...options, theme: options.theme ?? brand.editorial_profile?.theme })) || new Response(null, { status: 404 });
  } catch {
    return new Response(null, { status: 404 });
  }
}
