/** A photo that has a day and a night version. */
export function Photo({ name, height, alt, sizes = '100vw' }: { name: string; height: number; alt: string; sizes?: string }) {
  return (['day', 'night'] as const).map(t => (
    <img key={t} className={`only-${t}`} src={`/photos/${name}-${t}-1920.webp`} srcSet={[1280, 1920, 2880, 3840].map(w => `/photos/${name}-${t}-${w}.webp ${w}w`).join(', ')} sizes={sizes} width={3840} height={height} alt={alt} loading="lazy" />
  ))
}
