// 14 khu vực hợp lệ. Không có chuyền 13.
export const LINES = ['1','2','3','4','5','6','7','8','9','10','11','12','14','Collection']
export const sortOrder = code => code === 'Collection' ? 15 : Number(code)
