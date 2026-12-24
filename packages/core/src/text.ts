/** Text from chain or people, made harmless to show: no control, direction or invisible characters. */
export function cleanText(text: string, max: number): string {
  return text
    .normalize('NFC')
    .replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff\ufff9-\ufffb]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max)
}
