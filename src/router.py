"""Offline task routing with risk and bounded local project signals. No classifier API."""
import json
import re
import sys

MODELS = {
    "quick": ("gpt-6-luna", "low"),
    "standard": ("gpt-6.2-sol", "medium"),
    "complex": ("gpt-6.3-astra", "high"),
}
HIGH = re.compile(r"跨文件|跨模块|多文件|多模块|架构|重构|迁移|并发|死锁|复杂|数据一致性|安全关键|接口变更|生成代码|回归失败|多阶段|接口.{0,12}(类型|默认值|布局|定义变更)|内存越界|数据丢失|multi[- ]?(file|module|step)|cross[- ]?(file|module)|refactor|architecture|migration|migrate|concurren|deadlock|complex|security|regression failure|memory corruption", re.I)
STANDARD = re.compile(r"修改功能|优化|功能|修复|调试|错误|异常|比较|对比|差异|测试|脚本|模块|实现|fix|debug|implement|feature|compare|test|script|module|error", re.I)
QUICK = re.compile(r"解释|查找|搜索|定位变量|注释|格式化|重命名|拼写|总结|简单|explain|find|search|comment|format|rename|typo|summari[sz]e", re.I)
FILES = re.compile(r"[\w./\\-]+\.(?:c|h|cpp|hpp|cxx|py|js|ts|json|ya?ml|m|slx|xml|toml|md|java|rs|go|cs|html|css)\b",re.I)
FOLLOWUP = re.compile(r"继续|重试|仍然|还是|没解决|再次|上一轮|前面|上次|continue|retry|still|previous",re.I)
STRUCTURAL = re.compile(r"接口|数据结构|总线|标定|内存|中断|尺寸|单位|类型|interface|schema|calibration|memory|interrupt",re.I)
RANKS = ["quick","standard","complex"]
EFFORTS = ("low","medium","high","xhigh")
EXTREME = re.compile(r"极其复杂|极复杂|超复杂|极高推理|极高强度|穷尽式|exhaustive|xhigh",re.I)

def route(prompt, override="auto", context=None, effort_override="auto"):
    if not isinstance(prompt, str) or not prompt.strip():
        raise ValueError("请输入任务")
    if override not in ("auto", *MODELS):
        raise ValueError("无效的模型级别")
    if effort_override not in ("auto", *EFFORTS):
        raise ValueError("无效的推理强度")
    prompt = prompt.strip()
    context = context if isinstance(context,dict) else {}
    if override != "auto":
        inferred = route(prompt, "auto", context, effort_override)
        return dict(level=override,model=MODELS[override][0],effort=inferred["effort"],reason="模型手动指定；"+inferred["reason"])
    else:
        files = len({f.lower() for f in FILES.findall(prompt)})
        if len(prompt) >= 1000 or HIGH.search(prompt) or files >= 3:
            level, reason = "complex", "风险信号、多个文件或长指令"
        elif context.get("projectKind") in ("embedded-c","modeling") and STRUCTURAL.search(prompt) and not QUICK.search(prompt):
            level, reason = "complex", "项目结构与接口/数据风险"
        elif STANDARD.search(prompt) or files >= 2:
            level, reason = "standard", "常规编程、分析或调试任务"
        elif QUICK.search(prompt):
            level, reason = "quick", "轻量查找、解释或小修改"
        else:
            level, reason = "standard", "任务难度不明确，采用中档"
        if FOLLOWUP.search(prompt):
            history=context.get("recentRuns")
            if isinstance(history,list) and history:
                recent=[r for r in history[-3:] if isinstance(r,dict)]
                if recent and recent[-1].get("level") in RANKS:
                    prev=recent[-1]
                    rank=max(RANKS.index(level),RANKS.index(prev["level"]))
                    if prev.get("outcome") in ("failure","warning"):
                        rank=min(2,rank+1)
                        reason+="；上一轮异常，提升一档"
                    elif rank>RANKS.index(level):
                        reason+="；保持续聊难度"
                    level=RANKS[rank]
    if EXTREME.search(prompt):
        level, reason = "complex", reason+"；极高复杂度信号"
    model, effort = MODELS[level]
    history=context.get("recentRuns")
    recent=[r for r in history[-2:] if isinstance(r,dict)] if isinstance(history,list) else []
    repeated=FOLLOWUP.search(prompt) and len(recent)==2 and all(r.get("outcome") in ("failure","warning") for r in recent) and any(r.get("effort") in ("high","xhigh") or r.get("level")=="complex" for r in recent)
    if effort_override != "auto":
        effort, reason = effort_override, reason+"；推理强度手动指定"
    elif EXTREME.search(prompt) or (level=="complex" and repeated):
        effort, reason = "xhigh", reason+"；极高推理强度（复杂任务或重复异常）"
    else:
        reason += "；自动推理强度"
    return dict(level=level, model=model, effort=effort, reason=reason)

if __name__ == "__main__":
    try:
        data = json.load(sys.stdin)
        print(json.dumps(route(data["prompt"], data.get("override", "auto"),data.get("context"),data.get("effortOverride","auto")), ensure_ascii=False))
    except (KeyError, TypeError, ValueError) as exc:
        print(str(exc), file=sys.stderr)
        sys.exit(2)
