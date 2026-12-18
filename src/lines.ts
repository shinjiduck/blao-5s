export const lines=[...Array.from({length:12},(_,i)=>String(i+1)),'14','Collection']
export const label=(s:string)=>s==='Collection'?s:'Chuyền '+s.padStart(2,'0')
