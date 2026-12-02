/**
 * 场景内置清册文本，与 frontend/public/fixtures 下的 CSV 文件保持一致。
 * 规范场景：M22 批次含 B12（32 粒）与 B13（18 粒）。
 * B14 用于「只预览清册、未做入位」的反例核查。
 */
export const M22_MANIFEST_FILE_NAME = 'm22-分袋清册.csv'
export const M22_MANIFEST_CSV = `批次,袋号,粒数,备注
M22,B12,32,分袋清册
M22,B13,18,分袋清册
`

export const M22_B14_PREVIEW_FILE_NAME = 'm22-b14-仅预览.csv'
export const M22_B14_PREVIEW_CSV = `批次,袋号,粒数,备注
M22,B14,12,只预览未点收
`
