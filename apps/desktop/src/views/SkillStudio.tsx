import { useState } from 'react';
import {
  ArrowRight,
  Plus,
  X,
  FlaskConical,
  Play,
  Sparkles,
  Download,
  Braces,
  ShieldCheck,
  FileCheck2,
  ArrowUpRight,
} from 'lucide-react';
import { apiPost } from '../lib/api';
import { buildModelOptions, type Provider } from '../lib/types';
import {
  api,
  review,
  save,
  encode,
  when,
  json,
  type Store,
  type Skill,
  type Usage,
  type Result,
  type Choice,
  type Review,
} from '../lib/skills';
import { Dialog } from '../components/TowerParts';
import type { ViewKey } from '../lib/nav';

type Base = { providers: Provider[]; busy: boolean; work: (fn: () => Promise<void>) => Promise<void> };
function Model({
  providers,
  choice,
  select,
}: {
  providers: Provider[];
  choice: Choice;
  select: (x: Choice) => void;
}) {
  const list = buildModelOptions(providers.filter((x) => x.enabled));
  return (
    <select
      aria-label="选择模型"
      value={choice.provider_id ? choice.provider_id + '/' + choice.model : ''}
      onChange={(e) => {
        const m = list.find((m) => m.providerId + '/' + m.model === e.target.value);
        select(m ? { provider_id: m.providerId, model: m.model } : {});
      }}
    >
      <option value="">默认模型</option>
      {list.map((m) => (
        <option key={m.providerId + '/' + m.model} value={m.providerId + '/' + m.model}>
          {m.providerName} · {m.model}
        </option>
      ))}
    </select>
  );
}
function Cost({ rows }: { rows: Usage[] }) {
  return (
    <>
      {rows.map((v, i) => (
        <small key={i}>
          {v.model_id} · {v.usage_source === 'estimated' ? '≈ ' : ''}
          {v.prompt ?? '—'} 输入 / {v.completion ?? '—'} 输出 Token　
          {v.cost == null
            ? '费用未知'
            : (v.cost_source === 'actual' ? '实际 ' : '估算 ') + v.currency + ' ' + Number(v.cost.toFixed(8))}
        </small>
      ))}
    </>
  );
}
export function Creator({
  providers,
  draft,
  edit,
  busy,
  work,
  preview,
  test,
}: Base & {
  draft: string;
  edit: (v: string) => void;
  preview: (p: Skill) => Promise<void>;
  test: (p: Skill) => void;
}) {
  const [prompt, input] = useState(''),
    [choice, select] = useState<Choice>({}),
    [verified, set] = useState<Review>(),
    [problem, warn] = useState(''),
    [raw, original] = useState(''),
    [usage, cost] = useState<Usage[]>([]);
  const [mode, switchTo] = useState('表单');
  let fields: Partial<Skill> = {};
  try {
    fields = JSON.parse(draft) || {};
  } catch {
    /* JSON may be incomplete while typing. */
  }
  const update = (v: Partial<Skill>) => {
    edit(json({ ...fields, ...v }));
    set(undefined);
  };
  const validate = async () => {
    const r = await review(JSON.parse(draft));
    set(r);
    return r.bundle;
  };
  const generate = () =>
    work(async () => {
      const result = await apiPost<{ bundle?: Skill; raw?: string; issue?: string; usage: Usage[] }>(
        api + '/generate',
        { prompt, ...choice },
        180000,
      );
      set(undefined);
      warn(result.issue || '');
      original(result.raw || '');
      cost(result.usage);
      edit(result.bundle ? json(result.bundle) : result.raw || '');
      switchTo(result.bundle ? '表单' : 'JSON');
    });
  return (
    <div className="sk-columns sk-studio">
      <section className="sk-pane">
        <h2>技能草稿</h2>
        <div className="sk-wrap sk-segments">
          {['表单', 'JSON', '预览'].map((v) => (
            <button
              key={v}
              aria-pressed={mode === v}
              onClick={() => {
                if (v === '预览')
                  void work(async () => {
                    await validate();
                    switchTo(v);
                  });
                else switchTo(v);
              }}
            >
              {v}
            </button>
          ))}
        </div>
        {mode === 'JSON' ? (
          <label>
            完整技能清单
            <textarea
              className="sk-code"
              rows={22}
              value={draft}
              spellCheck={false}
              onChange={(e) => {
                edit(e.target.value);
                set(undefined);
              }}
            />
          </label>
        ) : mode === '预览' && verified ? (
          <>
            <strong>SKILL.md</strong>
            <pre>{verified.markdown}</pre>
            <details open>
              <summary>manifest.json 与输入输出定义</summary>
              <pre>{json(verified.bundle)}</pre>
            </details>
          </>
        ) : (
          <>
            <div className="sk-pair">
              <label>
                技能名称
                <input value={fields.title || ''} onChange={(e) => update({ title: e.target.value })} />
              </label>
              <label>
                版本号
                <input value={fields.version || ''} onChange={(e) => update({ version: e.target.value })} />
              </label>
            </div>
            <label>
              唯一标识
              <input value={fields.name || ''} onChange={(e) => update({ name: e.target.value })} />
            </label>
            <label>
              描述
              <textarea
                rows={2}
                value={fields.description || ''}
                onChange={(e) => update({ description: e.target.value })}
              />
            </label>
            <label>
              专业指令
              <textarea
                rows={5}
                value={fields.instructions || ''}
                onChange={(e) => update({ instructions: e.target.value })}
              />
            </label>
            <label>
              执行步骤 · 每行一步
              <textarea
                rows={3}
                value={Array.isArray(fields.workflow) ? fields.workflow.join('\n') : ''}
                onChange={(e) => update({ workflow: e.target.value.split('\n') })}
              />
            </label>
            <small>在 JSON 中可编辑工具、权限、输入输出 Schema、测试用例和依赖。</small>
          </>
        )}
        <footer className="sk-wrap">
          <button
            className="ghost-btn"
            disabled={busy}
            onClick={() => void work(async () => test(await validate()))}
          >
            <FlaskConical size={15} />
            测试草稿
          </button>
          <button
            className="primary-btn"
            disabled={busy}
            onClick={() => void work(async () => preview(await validate()))}
          >
            <ShieldCheck size={15} />
            提交安装审核
          </button>
        </footer>
      </section>
      <aside>
        <section className="sk-pane">
          <h3>
            <Sparkles size={17} /> 用 AI 创建
          </h3>
          <p>描述技能要解决的问题、输入材料和成果形式。</p>
          <textarea
            rows={5}
            aria-label="技能需求"
            value={prompt}
            onChange={(e) => input(e.target.value)}
            placeholder="帮我创建一个专业 Python 代码审查技能。"
          />
          <Model {...{ providers, choice, select }} />
          <button className="primary-btn" disabled={!prompt.trim() || busy} onClick={generate}>
            {busy ? '处理中…' : '生成并替换草稿'}
            <ArrowRight size={14} />
          </button>
          <Cost rows={usage} />
          {problem && <div className="sk-note">{problem}</div>}
          {raw && (
            <details>
              <summary>模型原始输出</summary>
              <pre>{raw}</pre>
            </details>
          )}
        </section>
        <section className="sk-pane">
          <h3>
            <Braces size={16} /> 运行边界
          </h3>
          <p>草稿测试只向所选模型发送内容，不能调用外部工具。安装前可以逐项查看变更和授权。</p>
          <p>保存新版本时请增加版本号。关闭本页前请复制或安装需要保留的草稿。</p>
        </section>
      </aside>
    </div>
  );
}

type Step = { name: string; version: string };
function ResultPane({ result }: { result: Result }) {
  return (
    <section className="sk-pane">
      <h3>
        <FileCheck2 size={17} />
        执行结果
      </h3>
      {result.steps.map((r, i) => (
        <div key={i} className="sk-result">
          <b>
            {i + 1}　{r.name} · v{r.version}
          </b>
          {r.file?.filename.endsWith('.xlsx') && typeof r.output.text === 'string' ? (
            <SheetPreview text={r.output.text} />
          ) : <pre>{typeof r.output.text === 'string' ? r.output.text : json(r.output)}</pre>}
          {r.assertions.map((a, i) => (
            <small key={i}>
              {a.ok ? '通过' : '未通过'} · 应包含 {a.contains}
            </small>
          ))}
          {r.file && (
            <button className="ghost-btn" onClick={() => save(r.file!)}>
              <Download size={15} />
              {r.file.filename}
            </button>
          )}
        </div>
      ))}
      <Cost rows={result.usage} />
    </section>
  );
}
export function SheetPreview({ text }: { text: string }) {
  const rows = text.split(/\r?\n/).filter((s) => s.trim()).map((s) =>
    s.trim().replaceAll('｜', '|').replace(/^\||\|$/g, '').split('|').map((v) => v.trim()),
  );
  const raw = (
    <div className="sk-raw">
      <small>未识别到完整表格，以下为模型原文。可在输入中指定表头，用竖线分隔各列后重试。</small>
      <pre>{text}</pre>
    </div>
  );
  const head = rows[0];
  if (rows.length < 2 || head.length < 2 || head.length > 16 || head.some((x) => !x) ||
      rows.some((r) => r.length !== head.length || r.some(cell => Array.from(cell).length > 32767))) return raw;
  const body = rows.slice(rows[1].every((s) => /^:?-{3,}:?$/.test(s)) ? 2 : 1);
  if (!body.length || body.length > 5000) return raw;
  return (
    <div className="sk-sheet" tabIndex={0} role="region" aria-label="工作表预览">
      <table>
        <thead><tr>{head.map((v, i) => <th key={i} scope="col">{v}</th>)}</tr></thead>
        <tbody>{body.slice(0, 100).map((row, i) => (
          <tr key={i}>{row.map((v, j) => <td key={j}>{v}</td>)}</tr>
        ))}</tbody>
      </table>
      {body.length > 100 && <small>仅预览前 100 行，下载文件查看全部内容。</small>}
    </div>
  );
}

export function Lab({
  data,
  providers,
  busy,
  work,
  initial,
  trial,
  refresh,
  navigate,
}: Base & {
  data: Store;
  initial: string;
  trial?: Skill;
  refresh: () => Promise<void>;
  navigate: (v: ViewKey) => void;
}) {
  const enabled = data.installed.filter((x) => x.enabled);
  const [draft, useDraft] = useState(trial);
  const [preview] = useState(() => !!trial && data.catalog.includes(trial));
  const sampleText = preview ? trial?.tests[0]?.input.text : undefined;
  const [steps, set] = useState<Step[]>([{ name: initial, version: '' }]);
  const first = enabled.find((x) => x.name === steps[0].name);
  const p = draft || first?.bundle;
  const [task, input] = useState(typeof sampleText === 'string' ? sampleText : ''),
    [asJson, format] = useState(false),
    [choice, select] = useState<Choice>({}),
    [compare, pick] = useState(''),
    [results, show] = useState<Result[]>([]),
    [project, scope] = useState(''),
    [agent, role] = useState('');
  const [tool, choose] = useState(''),
    [args, parameters] = useState('{}'),
    [book, attach] = useState<File>(),
    [pending, confirm] = useState<Result>(),
    [sample, sampleIndex] = useState(typeof sampleText === 'string' ? 0 : -1);
  const [issue, report] = useState('');
  function update(i: number, values: Partial<Step>) {
    set(steps.map((x, j) => (j === i ? { ...x, ...values } : x)));
    if (i === 0) {
      pick('');
      choose('');
      attach(undefined);
      sampleIndex(-1);
      useDraft(undefined);
    }
  }
  function changeCase(i: number) {
    sampleIndex(i);
    const value = p?.tests[i]?.input;
    if (value) {
      const simple = Object.keys(value).length === 1 && typeof value.text === 'string';
      input(simple ? String(value.text) : json(value));
      format(!simple);
    }
  }
  async function run(approve = '') {
    show([]);
    confirm(undefined);
    report('');
    try {
      if (!task.trim() && !book) throw Error('请输入测试任务或选择用例');
      const body = {
        steps: draft || !steps[0].name ? [] : steps,
        case: sample >= 0 && !compare && !steps[0].version ? sample : null,
        draft,
        input: asJson ? JSON.parse(task) : { text: task || '请分析工作簿' },
        ...choice,
        project,
        agent,
        tool,
        arguments: tool ? JSON.parse(args) : {},
        workbook: book ? await encode(book) : '',
        approve,
      };
      const r = await apiPost<Result>(api + '/run', body, 1800000);
      if (r.pending) {
        confirm(r);
        return;
      }
      show([r]);
      if (compare) {
        const second = await apiPost<Result>(
          api + '/run',
          { ...body, steps: [{ name: steps[0].name, version: compare }] },
          180000,
        );
        show([r, second]);
      }
    } catch (e) {
      report(e instanceof Error ? e.message : String(e));
    } finally {
      await refresh();
    }
  }
  function reject() {
    const id = pending?.pending;
    confirm(undefined);
    if (id)
      void work(async () => {
        await apiPost('/api/v1/tools/approvals/' + id + '/decide', { decision: 'reject' });
        await refresh();
      });
  }
  return (
    <>
      <div className="sk-columns sk-lab">
        <section className="sk-pane">
          <h2>测试任务</h2>
          {draft ? (
            <div className="sk-between">
              <b>{draft.title} · {preview ? '安装前试用' : '未安装草稿'}</b>
              <button className="sk-link" onClick={() => update(0, { name: '', version: '' })}>
                切换已安装技能
              </button>
            </div>
          ) : (
            <>
              {steps.map((s, i) => {
                const current = enabled.find((x) => x.name === s.name);
                return (
                  <div className="sk-step" key={i}>
                    <span>{i + 1}</span>
                    <select
                      aria-label={'选择技能 ' + (i + 1)}
                      value={s.name}
                      onChange={(e) => update(i, { name: e.target.value, version: '' })}
                    >
                      {steps.length === 1 && <option value="">自动匹配已启用技能</option>}
                      {enabled.map((it) => (
                        <option key={it.name} value={it.name}>
                          {it.bundle.title}
                        </option>
                      ))}
                    </select>
                    {current && (
                      <select
                        aria-label={'版本 ' + (i + 1)}
                        value={s.version}
                        onChange={(e) => update(i, { version: e.target.value })}
                      >
                        <option value="">v{current.version}</option>
                        {current.versions.slice(1).map((x) => (
                          <option key={x.version} value={x.version}>
                            v{x.version}
                          </option>
                        ))}
                      </select>
                    )}
                    {steps.length > 1 && (
                      <button
                        className="icon-btn"
                        aria-label="移除步骤"
                        onClick={() => {
                          if (i === 0) {
                            choose('');
                            attach(undefined);
                            sampleIndex(-1);
                          }
                          set(steps.filter((_, j) => i !== j));
                        }}
                      >
                        <X size={14} />
                      </button>
                    )}
                  </div>
                );
              })}
              {first && steps.length < 8 && (
                <button
                  className="sk-link"
                  onClick={() => {
                    pick('');
                    set([
                      ...steps,
                      {
                        name: enabled.find((x) => !steps.some((y) => y.name === x.name))?.name || first.name,
                        version: '',
                      },
                    ]);
                  }}
                >
                  <Plus size={13} />
                  添加下一步
                </button>
              )}
              {steps.length === 1 && first && first.versions.length > 1 && !tool && (
                <label>
                  对比版本
                  <select value={compare} onChange={(e) => pick(e.target.value)}>
                    <option value="">不对比</option>
                    {first.versions
                      .filter((x) => x.version !== (steps[0].version || first.version))
                      .map((x) => (
                        <option key={x.version} value={x.version}>
                          v{x.version}
                        </option>
                      ))}
                  </select>
                  <small>同一输入将分别调用两次模型。</small>
                </label>
              )}
            </>
          )}
          <div className="sk-pair">
            <label>
              模型
              <Model {...{ providers, choice, select }} />
            </label>
            <label>
              执行角色
              <select value={agent} onChange={(e) => role(e.target.value)}>
                <option value="">独立执行</option>
                {data.agents.map((a) => (
                  <option key={a.key} value={a.key}>
                    {a.name}
                  </option>
                ))}
              </select>
            </label>
          </div>
          {!!data.projects.length && (
            <label>
              项目范围
              <select value={project} onChange={(e) => scope(e.target.value)}>
                <option value="">未关联项目</option>
                {data.projects.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          {!!p?.tests.length && (
            <label>
              测试用例
              <select value={sample} onChange={(e) => changeCase(Number(e.target.value))}>
                <option value="-1">自定义任务</option>
                {p.tests.map((c, i) => (
                  <option key={i} value={i}>
                    用例 {i + 1} · {c.expected.slice(0, 42)}
                  </option>
                ))}
              </select>
            </label>
          )}
          {p?.analysis === 'data' && (
            <label>
              首张工作表 · XLSX 文件
              <input type="file" accept=".xlsx" onChange={(e) => attach(e.target.files?.[0])} />
            </label>
          )}
          <div className="sk-between">
            <b>输入内容</b>
            <label className="sk-tick">
              <input type="checkbox" checked={asJson} onChange={(e) => format(e.target.checked)} /> JSON
            </label>
          </div>
          <textarea
            rows={6}
            placeholder={asJson ? '输入 JSON 对象' : '描述要完成的任务，也可选择内置测试用例'}
            aria-label="输入测试任务"
            value={task}
            onChange={(e) => {
              input(e.target.value);
              sampleIndex(-1);
            }}
          />
          {sample >= 0 && p?.tests[sample] && <p>预期结果 · {p.tests[sample].expected}</p>}
          {!draft && p?.tools.length ? (
            <>
              <label>
                首步工具
                <select
                  value={tool}
                  onChange={(e) => {
                    choose(e.target.value);
                    pick('');
                    parameters(e.target.value === 'list_dir' ? '{"path":"."}' : '{}');
                  }}
                >
                  <option value="">不调用工具</option>
                  {p.tools.map((t) => (
                    <option key={t}>{t}</option>
                  ))}
                </select>
              </label>
              {tool && (
                <label>
                  工具参数 · JSON
                  <textarea rows={3} value={args} onChange={(e) => parameters(e.target.value)} />
                  <small>工具结果会发送至所选模型。</small>
                </label>
              )}
            </>
          ) : null}
          {issue && (
            <div className="sk-error" role="alert">
              {issue}
            </div>
          )}
          <button
            className="primary-btn"
            disabled={busy || (!enabled.length && !draft)}
            onClick={() => void work(() => run())}
          >
            <Play size={14} />
            {busy ? '正在执行…' : compare ? '开始版本对比' : '运行测试'}
          </button>
          {!providers.length && (
            <button className="sk-link" onClick={() => navigate('models')}>
              前往模型中心配置模型 <ArrowUpRight size={14} />
            </button>
          )}
        </section>
        <aside>
          {results.length ? (
            results.map((r, i) => <ResultPane key={i} result={r} />)
          ) : (
            <section className="sk-pane sk-empty">
              <FlaskConical size={28} />
              <b>执行结果</b>
              <p>运行后查看每步输出、Token、费用及可下载文件。</p>
            </section>
          )}
          <section className="sk-pane">
            <div className="sk-between">
              <h3>最近调用</h3>
              <button className="sk-link" onClick={() => navigate('tower')}>
                控制塔 <ArrowUpRight size={13} />
              </button>
            </div>
            {!data.logs.length && <small>暂无调用</small>}
            {data.logs.slice(0, 9).map((l) => (
              <div className="sk-log" key={l.id}>
                <div>
                  <b title={l.name}>{data.installed.find(x => x.name === l.name)?.bundle.title
                    ?? data.catalog.find(x => x.name === l.name)?.title ?? l.name}</b>
                  <small>
                    {l.mode === 'draft' ? '未安装测试' : l.mode} · v{l.version} · {when(l.started)}
                  </small>
                </div>
                <small title={l.code} data-status={l.status}>
                  {
                    (
                      {
                        completed: '已完成',
                        running: '执行中',
                        cancelled: '已取消',
                        failed: '失败',
                      } as Record<string, string>
                    )[l.status] ?? l.status
                  }
                </small>
              </div>
            ))}
          </section>
        </aside>
      </div>
      {pending && (
        <Dialog title="确认调用高风险工具" close={reject}>
          <div className="sk-dialog-body">
            <strong>
              {p?.title} · {pending.tool}
            </strong>
            <pre>{json(pending.arguments)}</pre>
            <p>将向所选 MCP 服务提交以上参数，并将结果提供给所选模型。本次批准只能使用一次。</p>
            <button className="ghost-btn" onClick={reject}>
              拒绝
            </button>
            <button className="primary-btn" onClick={() => void work(() => run(pending.pending))}>
              批准并继续
            </button>
          </div>
        </Dialog>
      )}
    </>
  );
}
