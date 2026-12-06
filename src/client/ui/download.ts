/** 让浏览器把一段文本存成文件（导出存档用）。 */
export function downloadText(text: string, fileName: string, type: string): void {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  link.click();
  // 下载在 click 之后才开始读 URL，晚一点再释放
  setTimeout(() => URL.revokeObjectURL(url), 0);
}
