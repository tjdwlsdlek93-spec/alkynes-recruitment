'use client';
import { useEffect, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { defaultDueDate, koreaDate } from '@/lib/scheduling';
import { useRecruitment } from '@/components/RecruitmentProvider';
import { Modal, Field, Actions, Empty, value } from '@/components/Forms';
import { AcceptanceMessage } from '@/components/AcceptanceMessage';
import { CandidateTimeline } from '@/components/CandidateTimeline';
import { CandidateStatusBadge } from '@/components/CandidateStatusBadge';
import { RESUME_MAX_BYTES, candidateStatuses, formatDateOnly, newStamp, type Candidate } from '@/lib/recruitment';
import { candidateStatus, endedCandidate, finalStatus } from '@/lib/candidate-state';
import { closedJob, latestRequest } from '@/lib/recruitment-view';
export default function Page() {
  const { data, commit, readOnly, storage } = useRecruitment();
  const resumeLimit = storage === 'sqlite' ? RESUME_MAX_BYTES : 1024 * 1024;
  const activeJob = (id: string) => data.requisitions.some(r => r.id === id && !r.excelMissing && !closedJob(r));
  const [page,setPage]=useState(1);
  const [editing, setEditing] = useState<Candidate | null | undefined>(),
    [query, setQuery] = useState(''),
    [historyId, setHistoryId] = useState(''),
    [acceptanceId, setAcceptanceId] = useState(''),
    [req, setReq] = useState(''),
    [status, setStatus] = useState(''),
    [group, setGroup] = useState('active'),
    [fileError, setFileError] = useState(''),
    [busy, setBusy] = useState(false),
    [removing, setRemoving] = useState<Candidate | null>(null);
  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get('requisition') || '';
    setReq(id);
    if (id && data.requisitions.some(r => r.id === id && closedJob(r))) setGroup('closed');
  }, []);
  const close = () => {
    setEditing(undefined);
    setFileError('');
  };
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setFileError('');
    setBusy(true);
    try {
      let resumeData = editing?.resumeData || '',
        resumeName = editing?.resumeName || '';
      if (form.get('removeResume')) {
        resumeData = '';
        resumeName = '';
      }
      const file = form.get('resume') as File;
      if (file?.size) {
        if (file.size > resumeLimit)
          throw Error('이력서는 '+(resumeLimit / 1024 / 1024)+'MB 이하 PDF 파일로 등록해 주세요.');
        const bytes = new Uint8Array(await file.slice(0, 5).arrayBuffer());
        if (new TextDecoder().decode(bytes) !== '%PDF-')
          throw Error('PDF 형식의 이력서만 등록할 수 있습니다.');
        resumeData = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result));
          reader.onerror = () => reject(Error('파일을 읽지 못했습니다.'));
          reader.readAsDataURL(new Blob([file], { type: 'application/pdf' }));
        });
        resumeName = file.name;
      }
      const fields = {
        requisitionId: value(form, 'requisitionId'),
        name: value(form, 'name'),
        source: value(form, 'source'),
        career: value(form, 'career'),
        phone: value(form, 'phone'),
        email: value(form, 'email'),
        status: value(form, 'status') as Candidate['status'],
        notes: editing?.excelStage !== undefined ? editing.notes : value(form, 'notes'),
        appNotes: editing?.excelStage !== undefined ? value(form, 'notes') : editing?.appNotes,
        resumeData,
        resumeId: form.get('removeResume') || file?.size ? undefined : editing?.resumeId,
        resumeName,
      };
      if (editing?.excelStage !== undefined) Object.assign(fields, { requisitionId: editing.requisitionId, name: editing.name, source: editing.source, status: editing.status });
      if (!fields.name || !fields.requisitionId)
        throw Error('채용건과 지원자 이름을 입력해 주세요.');
      if (
        await commit(
          '지원자 ' +
            fields.name +
            ': ' +
            (editing?.status || '신규') +
            ' → ' +
            fields.status,
          (draft) => {
            const job = draft.requisitions.find(r => r.id === fields.requisitionId);
            if ((!editing || editing.requisitionId !== fields.requisitionId) && (!job || job.excelMissing || closedJob(job)))
              throw Error('진행 중인 채용건을 선택해 주세요.');
            const person = editing ? draft.candidates.find(item => item.id === editing.id) : undefined;
            const previousStatus = person?.status;
            if (editing) {
              const current = draft.candidates.find(c => c.id === editing.id);
              if (!current) throw Error('원본 지원자가 변경되었습니다. 다시 확인해 주세요.');
              if (current.excelStage !== undefined) Object.assign(fields, { requisitionId: current.requisitionId, name: current.name, source: current.source, status: current.status, notes: current.notes });
              Object.assign(
                draft.candidates.find((c) => c.id === editing.id)!,
                fields,
                { updatedAt: new Date().toISOString() },
              );
            } else draft.candidates.unshift({ ...newStamp(), ...fields });
            if (fields.status === '인적성 진행' && previousStatus !== fields.status) {
              const candidate = editing ? person! : draft.candidates[0];
              draft.requests ||= [];
              const requests = draft.requests.filter(q => q.candidateId === candidate.id && q.stage === '인적성 검사 요청');
              if (!requests.some(q => q.status !== '취소' && q.examStatus !== '실시완료')) {
                const receivedAt = new Date().toISOString();
                draft.requests.unshift({
                  ...newStamp(), candidateId: candidate.id, requisitionId: candidate.requisitionId,
                  excelJobId: '', stage: '인적성 검사 요청', round: Math.max(0, ...requests.map(q => q.round)) + 1,
                  receivedAt, dueAt: new Date(defaultDueDate(koreaDate(receivedAt)) + '+09:00').toISOString(), completedAt: '', status: '요청 전',
                  examStatus: '미실시', owner: '', notes: '',
                });
              }
            }
          },
        )
      )
        close();
    } catch (e) {
      setFileError(e instanceof Error ? e.message : '파일을 읽지 못했습니다.');
    } finally {
      setBusy(false);
    }
  }
  const completedCandidate = (c: Candidate) => candidateStatus(c) === '실제 입사' || closedJob(data.requisitions.find(r => r.id === c.requisitionId)!);
  const rows = data.candidates.filter(
    (c) =>
      (!req || c.requisitionId === req) &&
      (group === 'all' || (group === 'ended' ? !completedCandidate(c) && endedCandidate(c) : group === 'closed' ? completedCandidate(c) : !completedCandidate(c) && !endedCandidate(c))) &&
      (status === '__archived' ? !!c.excelMissing : !c.excelMissing) &&
      (!status || status === '__archived' || candidateStatus(c) === status) &&
      (c.name + ' ' + c.source + ' ' + c.career + ' ' + [data.requisitions.find(r => r.id === c.requisitionId)?.role, data.requisitions.find(r => r.id === c.requisitionId)?.department, data.requisitions.find(r => r.id === c.requisitionId)?.code].join(' '))
        .toLowerCase()
        .includes(query.toLowerCase()),
  ).sort((a, b) => latestRequest(data, b.requisitionId, b.id).localeCompare(latestRequest(data, a.requisitionId, a.id)));
  useEffect(()=>setPage(1),[query,req,status,group]);
  const currentPage=Math.min(page,Math.max(1,Math.ceil(rows.length/30)));
  const acceptedPerson = data.candidates.find(c => c.id === acceptanceId && !c.excelMissing && ['최종합격', '입사확정'].includes(candidateStatus(c)));
  const historyPerson = data.candidates.find(c => c.id === historyId);
  const historyJob = data.requisitions.find(r => r.id === historyPerson?.requisitionId);
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">지원자</h1>
          <p className="mt-1 text-sm text-slate-500">
            진행중인 지원자를 기본으로 표시합니다. 불합격·지원포기·입사포기는 전형 종료에서, 실제 입사자는 채용 완료 기록에서 확인하세요.
          </p>
        </div>
        {!readOnly && <button
          className="btn-primary"
          disabled={readOnly || !data.requisitions.some(r => activeJob(r.id))}
          onClick={() => setEditing(null)}
        >
          + 지원자 등록
        </button>}
      </div>
      {!data.requisitions.some(r => activeJob(r.id)) && <p>먼저 진행 중인 채용 요청을 등록해 주세요.</p>}
      <div className="flex flex-wrap gap-3">
        <select className="field max-w-xs" aria-label="지원자 채용 분류" value={group} onChange={e => { setGroup(e.target.value); setReq(''); }}><option value="active">전형 진행중</option><option value="ended">전형 종료 (불합격·포기)</option><option value="closed">채용 완료 기록</option><option value="all">전체 지원자</option></select>
        <input
          className="field max-w-xs"
          aria-label="지원자 검색"
          placeholder="이름, 공고명, 부서, 경력 검색"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <select
          className="field max-w-xs"
          aria-label="채용건 필터"
          value={req}
          onChange={(e) => setReq(e.target.value)}
        >
          <option value="">전체 채용건</option>
          {data.requisitions.map((r) => (
            <option key={r.id} value={r.id}>
              {r.code} · {r.role}
            </option>
          ))}
        </select>
        <select
          className="field max-w-xs"
          aria-label="지원자 상태 필터"
          value={status}
          onChange={(e) => setStatus(e.target.value)}
        >
          <option value="">전체 상태</option>
          <option value="__archived">엑셀에서 제외된 기록</option>
          {candidateStatuses.map((s) => (
            <option key={s}>{s}</option>
          ))}
        </select>
      </div>
      <div className="card overflow-x-auto">
        <table className="candidates-table w-full whitespace-nowrap text-sm" aria-label="지원자 목록">
          <thead className="bg-slate-50 text-slate-500">
            <tr>
              {[
                '지원자',
                '지원 공고',
                '지원경로',
                '경력',
                '진행 상태',
                '출근일',
                '관리',
              ].map((h) => (
                <th className="px-5 py-3 text-left font-medium" key={h}>
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.slice((currentPage-1)*30,currentPage*30).map((c) => {
              const job = data.requisitions.find(r => r.id === c.requisitionId);
              return (
              <tr className="border-t" key={c.id}>
                <td className="candidate-name px-5 py-4 font-semibold">{c.name}</td>
                <td className="candidate-job min-w-[220px] max-w-sm whitespace-normal px-5 py-4"><span className="mobile-cell-label" aria-hidden="true">지원 공고</span>
                  <p className="break-keep font-bold">{job?.role || '공고 정보 없음'}</p>
                  <p className="mt-1 text-xs text-slate-500">{job?.department || '부서 미입력'} · {job?.code || '—'}</p>
                </td>
                <td className="px-5 py-4"><span className="mobile-cell-label" aria-hidden="true">지원경로</span>{c.source || '—'}</td>
                <td className="px-5 py-4"><span className="mobile-cell-label" aria-hidden="true">경력</span>{c.career || '—'}</td>
                <td className="px-5 py-4">
                  <span className="mobile-cell-label" aria-hidden="true">진행 상태</span><CandidateStatusBadge status={candidateStatus(c)} />
                </td>
                <td className="min-w-[180px] px-5 py-4"><span className="mobile-cell-label" aria-hidden="true">출근일</span>
                  {c.actualJoin ? <><p className="font-semibold">{formatDateOnly(c.actualJoin)}</p><p className="mt-1 text-sm text-slate-500">08시 30분</p></> : ['최종합격', '입사확정'].includes(candidateStatus(c)) ? <><p className="font-semibold">전화로 협의</p><p className="mt-1 text-sm text-slate-500">08시 30분</p></> : '—'}
                </td>
                <td className="candidate-actions px-5 py-4">
                  <div className="flex flex-wrap gap-2">
                    <button
                      className="btn-secondary"
                      onClick={() => setEditing(c)}
                    >
                      {readOnly ? '상세 보기' : '상세 / 수정'}
                    </button>
                    <button className="btn-secondary" onClick={() => setHistoryId(c.id)}>진행 이력</button>
                    {!c.excelMissing && ['최종합격', '입사확정'].includes(candidateStatus(c)) && <button className="btn-primary" onClick={() => setAcceptanceId(c.id)}>합격 안내문</button>}
                    <Link
                      className="btn-secondary"
                      href={'/interviews?candidate=' + c.id}
                    >
                      {readOnly ? '면접 보기' : '면접 관리'}
                    </Link>
                  </div>
                </td>
              </tr>
              );
            })}
          </tbody>
        </table>
        {!rows.length && <Empty>조건에 맞는 지원자가 없습니다.</Empty>}
      </div>
      {rows.length>30 && <nav aria-label="지원자 목록 페이지" className="flex items-center justify-center gap-3"><button className="btn-secondary" disabled={currentPage<=1} onClick={()=>setPage(currentPage-1)}>이전</button><span>{currentPage} / {Math.ceil(rows.length/30)} · 총 {rows.length}명</span><button className="btn-secondary" disabled={currentPage*30>=rows.length} onClick={()=>setPage(currentPage+1)}>다음</button></nav>}
      {acceptedPerson && <AcceptanceMessage key={acceptedPerson.id} person={acceptedPerson} role={data.requisitions.find(r => r.id === acceptedPerson.requisitionId)?.role || '채용'} onClose={() => setAcceptanceId('')} />}
      {historyPerson && <Modal title={historyPerson.name + ' · 지원자 진행 이력'} onClose={() => setHistoryId('')}>
        <p className="font-bold">{historyJob?.role || '공고 정보 없음'}</p>
        <p className="mt-1 text-sm text-slate-500">{historyJob?.department} · {historyJob?.code}</p>
        <CandidateTimeline candidateId={historyPerson.id} expanded />
      </Modal>}
      {editing !== undefined && (
        <Modal
          title={editing ? '지원자 상세 / 수정' : '지원자 등록'}
          onClose={() => {
            if (!busy) close();
          }}
        >
          {editing?.excelStage !== undefined && (
            <p className="mb-4 rounded-xl bg-slate-50 p-3 text-sm">
              {finalStatus(editing.excelFinal) ? '최종 결과 반영 상태' : '엑셀 선발 단계'}: {finalStatus(editing.excelFinal) ? candidateStatus(editing) : editing.excelStage || '미입력'} · 최종 결과:{' '}
              {editing.excelFinal || '미입력'} · 실제입사일:{' '}
              {editing.actualJoin ? formatDateOnly(editing.actualJoin) : '미입력'}
            </p>
          )}
          {editing?.id.startsWith('excel-person-') && <p className="mb-3 break-all text-xs text-slate-500">지원자 고유번호: <span className="select-all">{editing.id}</span></p>}
          {editing && <CandidateTimeline candidateId={editing.id} />}
          {editing?.excelStage !== undefined && <p className="mb-4 text-sm text-slate-500">이름·채용건·진행상태는 엑셀에서 수정합니다. 연락처·이력서·개인 메모는 앱에만 저장합니다.</p>}
          <form onSubmit={save}>
            <fieldset
              disabled={busy || readOnly}
              className="grid grid-cols-1 gap-4 sm:grid-cols-2"
            >
              <Field label="채용건 *">
                <select
                  className="field"
                  name="requisitionId"
                  disabled={editing?.excelStage !== undefined}
                  required
                  defaultValue={editing?.requisitionId || (activeJob(req) ? req : '')}
                >
                  <option value="">채용건 선택</option>
                  {data.requisitions.filter(r => editing?.requisitionId === r.id || (!r.excelMissing && !closedJob(r))).map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.code} · {r.department} / {r.role}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="지원자 이름 *">
                <input
                  className="field"
                  name="name"
                  disabled={editing?.excelStage !== undefined}
                  required
                  maxLength={80}
                  defaultValue={editing?.name}
                />
              </Field>
              <Field label="지원경로">
                <input
                  className="field"
                  name="source"
                  disabled={editing?.excelStage !== undefined}
                  maxLength={80}
                  placeholder="사람인, 잡코리아, 추천 등"
                  defaultValue={editing?.source}
                />
              </Field>
              <Field label="경력">
                <input
                  className="field"
                  name="career"
                  maxLength={200}
                  defaultValue={editing?.career}
                />
              </Field>
              <Field label="연락처">
                <input
                  className="field"
                  name="phone"
                  type="tel"
                  maxLength={40}
                  defaultValue={editing?.phone}
                />
              </Field>
              <Field label="이메일">
                <input
                  className="field"
                  name="email"
                  type="email"
                  maxLength={200}
                  defaultValue={editing?.email}
                />
              </Field>
              <Field label="진행 상태">
                <select
                  className="field"
                  name="status"
                  disabled={editing?.excelStage !== undefined}
                  defaultValue={editing?.status || '검토중'}
                >
                  {candidateStatuses.map((s) => (
                    <option key={s}>{s}</option>
                  ))}
                </select>
              </Field>
              <Field label={`이력서 (PDF, ${resumeLimit / 1024 / 1024}MB 이하)`}>
                <input
                  className="field"
                  name="resume"
                  type="file"
                  accept=".pdf,application/pdf"
                />
              </Field>
              {(editing?.resumeData || editing?.resumeId) && (
                <div className="col-span-full space-y-2">
                  <a
                    className="text-sm underline"
                    href={editing.resumeData || '/__alkynes/attachments/' + editing.resumeId}
                    download={editing.resumeName}
                  >
                    이력서 다운로드: {editing.resumeName}
                  </a>
                  <label className="block text-sm">
                    <input type="checkbox" name="removeResume" /> 기존 이력서
                    삭제
                  </label>
                </div>
              )}
              <div className="col-span-full">
                <Field label="개인 메모 (앱에만 저장)">
                  <textarea
                    className="field"
                    name="notes"
                    rows={3}
                    maxLength={3000}
                    defaultValue={editing?.excelStage !== undefined ? editing.appNotes : editing?.notes}
                  />
                </Field>
              </div>
              {fileError && (
                <p role="alert" className="col-span-full text-sm text-red-700">
                  {fileError}
                </p>
              )}
              <Actions onCancel={close} label={busy ? '저장 중…' : '저장'} />
              {editing && (
                <button
                  type="button"
                  className="text-left text-sm text-red-700 underline"
                  onClick={() => setRemoving(editing)}
                >
                  지원자 삭제
                </button>
              )}
            </fieldset>
          </form>
        </Modal>
      )}
      {removing && (
        <Modal title="지원자 삭제 확인" onClose={() => setRemoving(null)}>
          <p>
            {removing.name} 지원자와 연결된 면접·평가를 모두 삭제합니다. 되돌릴
            수 없습니다.
          </p>
          <div className="mt-5 flex justify-end gap-2">
            <button className="btn-secondary" onClick={() => setRemoving(null)}>
              취소
            </button>
            <button
              className="btn-primary"
              onClick={async () => {
                if (
                  await commit(
                    removing.name +
                      ' 지원자와 연결된 면접·평가를 삭제했습니다.',
                    (d) => {
                      const ids = d.interviews
                        .filter((i) => i.candidateId === removing.id)
                        .map((i) => i.id);
                      d.evaluations = d.evaluations.filter(
                        (e) => !ids.includes(e.interviewId),
                      );
                      d.interviews = d.interviews.filter(
                        (i) => i.candidateId !== removing.id,
                      );
                      d.requests = (d.requests || []).filter(
                        (q) => q.candidateId !== removing.id,
                      );
                      d.candidates = d.candidates.filter(
                        (c) => c.id !== removing.id,
                      );
                    },
                  )
                ) {
                  setRemoving(null);
                  close();
                }
              }}
            >
              삭제 확인
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}
