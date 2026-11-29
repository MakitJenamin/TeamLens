const COMMAND_NAME = /<command-name>\s*([^<]*?)\s*<\/command-name>/;
const COMMAND_ARGS = /<command-args>\s*([^<]*?)\s*<\/command-args>/;

/**
 * Đoạn trích prompt để hiển thị. Lệnh slash của Claude Code được ghi dạng
 * `<command-name>/clear</command-name><command-message>…`; hiện gọn thành `/clear <args>`.
 */
export function displayExcerpt(text: string): string {
  const name = COMMAND_NAME.exec(text)?.[1];
  if (!name) return text;
  const args = COMMAND_ARGS.exec(text)?.[1];
  return args ? `${name} ${args}` : name;
}
