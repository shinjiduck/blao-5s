import React,{useState,useEffect,useRef} from 'react'
import {ClipboardPlus,ChartColumn,CalendarDays,Camera,ImagePlus,RefreshCw,Send,X,Inbox,ChevronDown,Clock3,UserRound,CheckCircle2} from 'lucide-react'
import {lines,label} from './lines'
type Row={id:string,line:string,person:string,created:number,photos:string[],violations?:string[]}
type Pic={file:File,url:string,violation:string}
type Sum={line:string,reports:number,photos:number}
const zone={timeZone:'Asia/Ho_Chi_Minh'}
const clock=(ms:number)=>new Date(ms).toLocaleString('vi-VN',zone)
const photo=(k:string)=>'/api/reports?photo='+k
const PAGE=20
const VIOLATIONS=['Không kê hàng lên kệ/pallet','Hàng hóa để dưới sàn','Không bọc/rỗ che chắn hàng hóa','Bọc/rỗ bẩn hoặc rách','Hàng hóa sai vị trí','Hàng xếp lộn xộn','Không vệ sinh khu vực','Máy móc/bàn thao tác bẩn','Sàn có rác, bụi, dầu hoặc nước','Vật sắc nhọn để sai nơi quy định','Không khóa tủ vật sắc nhọn','Dụng cụ sắc nhọn để ngoài tủ','Lối đi hoặc thiết bị bị che chắn','Khác']
// crypto.randomUUID chỉ có trên HTTPS/localhost; getRandomValues dùng được mọi nơi.
const uuid=()=>{const b=crypto.getRandomValues(new Uint8Array(16));b[6]=b[6]&15|64;b[8]=b[8]&63|128;const h=[...b].map(x=>x.toString(16).padStart(2,'0')).join('');return h.slice(0,8)+'-'+h.slice(8,12)+'-'+h.slice(12,16)+'-'+h.slice(16,20)+'-'+h.slice(20)}
async function problem(r:Response){try{return (await r.json()).error||''}catch{return ''}}
export default function Page(){
 const [rows,setRows]=useState<Row[]>([]),[sum,S]=useState<Sum[]>([]),[next,X2]=useState(''),[line,L]=useState(''),[name,N]=useState(''),[pics,P]=useState<Pic[]>([]),[filter,F]=useState(''),[date,D]=useState(''),[msg,M]=useState(''),[busy,B]=useState(false),[loading,A]=useState(true),[more,MO]=useState(false),[failed,E]=useState(false),[zoom,Z]=useState(''),[today,T]=useState(''),[tick,K]=useState(0)
 const camera=useRef<HTMLInputElement>(null),gallery=useRef<HTMLInputElement>(null),dialog=useRef<HTMLDialogElement>(null),trap=useRef<HTMLInputElement>(null),draft=useRef(uuid()),seq=useRef(0)
 const query=(before='')=>{const q=new URLSearchParams({limit:String(PAGE)});if(filter)q.set('line',filter);if(date)q.set('date',date);if(before)q.set('before',before);return '/api/reports?'+q}
 async function refresh(){
 const my=++seq.current;A(true)
 try{
 const [r,s]=await Promise.all([fetch(query(),{cache:'no-store'}),fetch('/api/reports?summary=1'+(date?'&date='+date:''),{cache:'no-store'})])
 if(!r.ok||!s.ok)throw Error()
 const [list,stats]=await Promise.all([r.json(),s.json()])
 if(my!==seq.current)return
 setRows(list);S(stats);X2(r.headers.get('X-Next')||'');E(false)
 }catch{if(my===seq.current)E(true)}finally{if(my===seq.current)A(false)}
 }
 async function loadMore(){
 if(!next||more)return
 const my=seq.current;MO(true)
 try{const r=await fetch(query(next),{cache:'no-store'});if(!r.ok)throw Error();const list:Row[]=await r.json();if(my!==seq.current)return;setRows(old=>[...old,...list.filter(x=>!old.some(o=>o.id===x.id))]);X2(r.headers.get('X-Next')||'')}catch{E(true)}finally{MO(false)}
 }
 useEffect(()=>{T(new Date().toLocaleDateString('vi-VN',{...zone,weekday:'long',day:'2-digit',month:'2-digit',year:'numeric'}));try{N(localStorage.getItem('reporter')||'')}catch{}},[])
 useEffect(()=>{refresh()},[filter,date,tick])
 function add(el:HTMLInputElement){
 const arr=Array.from(el.files||[]);el.value='';if(!arr.length)return
 if(pics.length+arr.length>5)return M('Mỗi báo cáo được đính kèm tối đa 5 ảnh.')
 if(arr.some(f=>!['image/jpeg','image/png','image/webp'].includes(f.type)||f.size>10485760))return M('Hãy chọn ảnh JPG, PNG hoặc WebP tối đa 10 MB mỗi ảnh.')
 P([...pics,...arr.map(file=>({file,url:URL.createObjectURL(file),violation:''}))]);M('')
 }
 async function send(){
 if(busy)return
 if(!line||!name.trim()||!pics.length||pics.some(p=>!p.violation))return M('Hãy chọn chuyền, nhập họ tên, đính kèm ảnh và chọn lỗi cho từng ảnh.')
 B(true);M('')
 const body=new FormData();body.append('id',draft.current);body.append('person',name.trim());body.append('line',line);body.append('website',trap.current?.value||'');body.append('violations',JSON.stringify(pics.map(p=>p.violation)));pics.forEach(p=>body.append('photos',p.file))
 try{
 const res=await fetch('/api/reports',{method:'POST',headers:{'x-report':'5s'},body})
 if(!res.ok){M((await problem(res))||'Chưa lưu được báo cáo (lỗi '+res.status+'). Dữ liệu vẫn còn, hãy bấm gửi lại.');return}
 const row:Row=await res.json()
 M('Đã lưu '+label(row.line)+' · '+clock(row.created));pics.forEach(p=>URL.revokeObjectURL(p.url));P([]);L('');draft.current=uuid()
 try{localStorage.setItem('reporter',name.trim())}catch{}
 F('');D('');K(t=>t+1)
 }catch{M('Mất kết nối khi gửi. Dữ liệu vẫn còn, hãy bấm gửi lại — hệ thống sẽ không tạo báo cáo trùng.')}finally{B(false)}
 }
 const of=(l:string)=>sum.find(s=>s.line===l)
 const shown=filter?sum.filter(s=>s.line===filter):sum
 const stats:[string,number][]=[['Báo cáo',shown.reduce((a,s)=>a+s.reports,0)],['Chuyền có báo cáo',shown.filter(s=>s.reports>0).length],['Ảnh',shown.reduce((a,s)=>a+s.photos,0)]]
 return <>
 <header><div className="wrap top"><strong><i/>BLAO SPORT</strong><span><CalendarDays size={18}/>{today}</span></div></header>
 <main className="wrap"><div className="hero"><h1>Báo cáo vi phạm 5S</h1><p>Ghi nhận hiện trường và theo dõi vi phạm theo chuyền.</p>
 <svg className="factory" viewBox="0 0 360 100" fill="none" stroke="#66ada8" strokeWidth="1.5" aria-hidden="true"><path d="M0 94H360M249 68L252 13H268L271 68M283 68L286 28H299L302 68" fill="#c5e6df"/><path d="M54 94V52L115 24V52L176 24V52L237 24V53H320V94Z" fill="#dbefeb"/><path d="M54 53H237M237 53V94M256 94V66H300V94M256 73H300M256 81H300M256 89H300"/>{[69,96,130,157,191,218].map(x=><rect key={x} x={x} y="65" width="11" height="15" fill="#92cec2"/>)}{[35,335].map(x=><g key={x}><ellipse cx={x} cy="69" rx="10" ry="18" fill="#a9dace"/><path d={'M'+x+' 94v-25'}/></g>)}</svg></div>
 <div className="grid"><section><h2><ClipboardPlus/>Tạo báo cáo</h2>
 <fieldset disabled={busy} onChange={()=>M('')}>
 <b>Chuyền vi phạm</b><div className="lines">{lines.map(s=><button key={s} aria-pressed={s===line} onClick={()=>{L(s);M('')}}>{s.padStart(2,'0')}</button>)}</div>
 <label htmlFor="person">Người báo cáo</label><div className="control"><UserRound size={18}/><input id="person" maxLength={100} autoComplete="name" value={name} onChange={e=>N(e.target.value)} placeholder="Nhập họ và tên"/></div>
 <input ref={trap} className="hp" name="website" tabIndex={-1} autoComplete="off" aria-hidden="true"/>
 <b>Ảnh hiện trường <small>{pics.length}/5 ảnh</small></b>
 <input hidden type="file" accept="image/*" capture="environment" ref={camera} onChange={e=>add(e.target)}/><input hidden type="file" multiple accept="image/jpeg,image/png,image/webp" ref={gallery} onChange={e=>add(e.target)}/>
 {pics.length>0&&<div className="photo-list">{pics.map((p,i)=><div className="photo-item" key={p.url}><img src={p.url} alt="Ảnh đã chọn"/><select aria-label={'Lỗi vi phạm ảnh '+(i+1)} value={p.violation} onChange={e=>P(old=>old.map((x,j)=>j===i?{...x,violation:e.target.value}:x))}><option value="">Chọn lỗi vi phạm ảnh {i+1}</option>{VIOLATIONS.map(v=><option key={v}>{v}</option>)}</select><button aria-label="Bỏ ảnh" onClick={()=>{URL.revokeObjectURL(p.url);P(pics.filter(x=>x!==p));M('')}}><X size={16}/></button></div>)}</div>}
 <div className="upload" onDragOver={e=>e.preventDefault()} onDrop={e=>{e.preventDefault();if(!busy&&e.dataTransfer.files.length){gallery.current!.files=e.dataTransfer.files;add(gallery.current!)}}}>
 <button onClick={()=>gallery.current?.click()}><ImagePlus/>Tải ảnh lên</button><button onClick={()=>camera.current?.click()}><Camera/>Chụp ảnh</button>
 <small>JPG, PNG, WebP · Tối đa 10 MB mỗi ảnh</small></div>
 <p className="warn">⚠ Bất kỳ ai có liên kết đều xem được ảnh, họ tên và giờ gửi. Vui lòng tránh để lộ thông tin nội bộ trong ảnh.</p><button className="primary" disabled={busy} onClick={send}><Send size={18}/>{busy?'Đang gửi…':'Gửi báo cáo'}</button>
 {msg&&<div role="status" className={msg.startsWith('Đã')?'good':'error'}>{msg.startsWith('Đã')&&<CheckCircle2 size={18}/>}{msg}</div>}
 <small className="time"><Clock3 size={15}/>Tự động lưu giờ gửi theo giờ Việt Nam</small>
 </fieldset></section>
 <section><h2><ChartColumn/>Tổng hợp vi phạm<button className="refresh" disabled={loading||busy} onClick={refresh} aria-label="Làm mới" title="Làm mới"><RefreshCw size={18}/></button></h2>
 <div className="filters"><div className="control"><select aria-label="Lọc chuyền" value={filter} onChange={e=>F(e.target.value)}><option value="">Tất cả chuyền</option>{lines.map(l=><option value={l} key={l}>{label(l)} ({of(l)?.reports||0})</option>)}</select><ChevronDown size={17}/></div>
 <div className="control date"><CalendarDays size={17}/>{!date&&<span>Tất cả ngày</span>}<input type="date" aria-label="Lọc ngày" value={date} onClick={e=>{try{e.currentTarget.showPicker()}catch{}}} onChange={e=>D(e.target.value)}/></div></div>
 {(filter||date)&&<button className="reset" onClick={()=>{D('');F('')}}>Xóa bộ lọc</button>}
 <div className="stats">{stats.map(([k,v])=><div key={k}><strong>{loading||failed?'–':v}</strong>{k}</div>)}</div>
 <h3>Danh sách báo cáo</h3>
 {failed&&<p className="error">Không tải được danh sách. Hãy bấm làm mới.</p>}
 {loading?<p>Đang tải…</p>:!failed&&!rows.length?<div className="empty"><Inbox size={38}/><b>{date||filter?'Không có báo cáo phù hợp':'Chưa có báo cáo'}</b><p>{date||filter?'Thử chọn chuyền hoặc ngày khác.':'Báo cáo đã gửi sẽ hiển thị tại đây.'}</p></div>:rows.map(r=><article key={r.id}><b>{label(r.line)}</b><time>{clock(r.created)}</time><p>{r.person}</p><div className="report-photos">{r.photos.map((k,i)=><div className="report-photo" key={k}><button onClick={()=>{Z(photo(k));dialog.current?.showModal()}}><img loading="lazy" src={photo(k)} alt={'Xem ảnh '+label(r.line)}/></button><small>{r.violations?.[i]||'Chưa phân loại'}</small></div>)}</div></article>)}
 {!loading&&next&&<button className="reset" disabled={more} onClick={loadMore}>{more?'Đang tải…':'Xem thêm'}</button>}</section></div></main>
 <dialog ref={dialog} onClick={()=>dialog.current?.close()}><button aria-label="Đóng"><X/></button>{zoom&&<img src={zoom} alt="Ảnh hiện trường"/>}</dialog></>
}
