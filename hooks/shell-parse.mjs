// Small shell-command splitter for guard-bash.mjs. Not a full shell grammar:
// it only finds where each simple command starts and what its words are.
//
// Result shape
//   list     = [andOr, ...]                  separated by ; newline & (and stray parentheses)
//   andOr    = [{ op, pipeline }, ...]       op is null | "&&" | "||"
//   pipeline = [command, ...]                separated by |
//   command  = { words, subs, stdin, group } group is the list inside ( ... ), else null
//   word     = { text, dynamic }             quotes removed; dynamic when it holds an expansion
// `subs` are the lists inside $(...), `...` and <(...). `stdin` is here-document/here-string text.

const SUB_PLACEHOLDER = "$()";
// Only these separate words; NBSP, VT and FF are ordinary characters to the shell
const BLANKS = " \t\r";
const WORD_END = new Set([...BLANKS, ..."\n;&|()<>"]);

class Parser {
  constructor(src) {
    this.src = src;
    this.pos = 0;
    this.pendingHeredocs = [];
    this.incomplete = false;
  }

  startsWith(text) {
    return this.src.startsWith(text, this.pos);
  }

  // Parses until `)` when nested, otherwise until the end of input.
  parseList(nested) {
    const list = [];
    let andOr = [];
    let pipeline = [];
    let op = null;
    let command = newCommand();

    const endCommand = () => {
      if (!isEmpty(command)) pipeline.push(command);
      command = newCommand();
    };
    const endPipeline = (nextOp) => {
      endCommand();
      if (pipeline.length > 0) andOr.push({ op: andOr.length > 0 ? op : null, pipeline });
      pipeline = [];
      op = nextOp;
    };
    const endAndOr = () => {
      endPipeline(null);
      if (andOr.length > 0) list.push(andOr);
      andOr = [];
    };

    while (this.pos < this.src.length) {
      const c = this.src[this.pos];
      if (c === "\n") {
        this.pos += 1;
        this.readHeredocBodies();
        // A newline right after && || | continues the same and-or list
        const continues = isEmpty(command) && (pipeline.length > 0 || op !== null);
        if (!continues) endAndOr();
      } else if (BLANKS.includes(c)) {
        this.pos += 1;
      } else if (this.startsWith("\\\n")) {
        this.pos += 2;
      } else if (c === "#") {
        while (this.pos < this.src.length && this.src[this.pos] !== "\n") this.pos += 1;
      } else if (this.startsWith("&&") || this.startsWith("||")) {
        const next = this.src.slice(this.pos, this.pos + 2);
        this.pos += 2;
        endPipeline(next);
      } else if (c === "|") {
        this.pos += this.startsWith("|&") ? 2 : 1;
        endCommand();
      } else if (c === ";" || (c === "&" && !this.startsWith("&>"))) {
        this.pos += 1;
        endAndOr();
      } else if (c === "(") {
        if (!isEmpty(command)) endAndOr();
        const arithmeticEnd = this.findArithmeticEnd(this.pos);
        if (arithmeticEnd !== -1) {
          this.pos = arithmeticEnd;
        } else {
          this.pos += 1;
          command.group = this.parseList(true);
        }
      } else if (c === ")") {
        this.pos += 1;
        endAndOr();
        if (nested) return list;
      } else if (!this.readRedirection(command)) {
        const start = this.pos;
        command.words.push(this.readWord(command));
        if (this.pos === start) {
          // Never expected, but a stalled hook would let the command through
          this.incomplete = true;
          this.pos += 1;
        }
      }
    }
    if (nested || this.pendingHeredocs.length > 0) this.incomplete = true;
    endAndOr();
    return list;
  }

  // `((...))` and `$((...))` are arithmetic. Returns the index after it, or -1.
  findArithmeticEnd(open) {
    if (!this.src.startsWith("((", open)) return -1;
    let depth = 0;
    for (let i = open; i < this.src.length; i += 1) {
      if (this.src[i] === "(") depth += 1;
      if (this.src[i] === ")") depth -= 1;
      if (depth === 1 && this.src[i] === ")") return this.src[i + 1] === ")" ? i + 2 : -1;
    }
    return -1;
  }

  readRedirection(command) {
    const match = /^(?:\d*(<<<|<<-?|<>|<&|>>|>\||>&|<(?!\()|>(?!\())|(&>>?))/.exec(
      this.src.slice(this.pos, this.pos + 16),
    );
    if (!match) return false;
    const op = match[1] ?? match[2];
    this.pos += match[0].length;
    while (this.src[this.pos] === " " || this.src[this.pos] === "\t") this.pos += 1;
    const start = this.pos;
    const target = this.readWord(command);
    if (op === "<<<") {
      command.stdin = target.text;
    } else if (op === "<<" || op === "<<-") {
      const quoted = /['"\\]/.test(this.src.slice(start, this.pos));
      this.pendingHeredocs.push({ command, delimiter: target.text, quoted, stripTabs: op === "<<-" });
    }
    return true;
  }

  readHeredocBodies() {
    for (const { command, delimiter, quoted, stripTabs } of this.pendingHeredocs.splice(0)) {
      const lines = [];
      let closed = false;
      while (!closed && this.pos < this.src.length) {
        const newline = this.src.indexOf("\n", this.pos);
        const end = newline === -1 ? this.src.length : newline;
        const raw = this.src.slice(this.pos, end);
        const line = stripTabs ? raw.replace(/^\t+/, "") : raw;
        this.pos = Math.min(end + 1, this.src.length);
        if (line === delimiter) closed = true;
        else lines.push(line);
      }
      if (!closed) this.incomplete = true;
      command.stdin = lines.join("\n");
      if (!quoted) this.collectSubstitutions(command.stdin, command);
    }
  }

  // An unquoted here-document body still runs its $(...) and `...`
  collectSubstitutions(text, command) {
    const inner = new Parser(text);
    while (inner.pos < text.length) {
      if (text[inner.pos] === "\\") inner.pos += 2;
      else if (inner.readExpansion(command) === null) inner.pos += 1;
    }
    if (inner.incomplete) this.incomplete = true;
  }

  // Reads $(...), $((...)), ${...} or `...` at the cursor. Returns its text, or null if none is there.
  readExpansion(command) {
    if (this.startsWith("$(")) {
      const arithmeticEnd = this.findArithmeticEnd(this.pos + 1);
      if (arithmeticEnd !== -1) {
        this.pos = arithmeticEnd;
        return SUB_PLACEHOLDER;
      }
      this.pos += 2;
      command.subs.push(this.parseList(true));
      return SUB_PLACEHOLDER;
    }
    if (this.startsWith("${")) {
      const start = this.pos;
      const end = this.src.indexOf("}", start);
      if (end === -1) this.incomplete = true;
      this.pos = end === -1 ? this.src.length : end + 1;
      return this.src.slice(start, this.pos);
    }
    if (this.src[this.pos] === "`") {
      let body = "";
      this.pos += 1;
      while (this.pos < this.src.length && this.src[this.pos] !== "`") {
        if (this.src[this.pos] === "\\" && /[`\\$]/.test(this.src[this.pos + 1] ?? "")) this.pos += 1;
        body += this.src[this.pos];
        this.pos += 1;
      }
      if (this.pos >= this.src.length) this.incomplete = true;
      this.pos += 1;
      const inner = parseShell(body);
      command.subs.push(inner.list);
      if (inner.incomplete) this.incomplete = true;
      return SUB_PLACEHOLDER;
    }
    return null;
  }

  readWord(command) {
    let text = "";
    let dynamic = false;
    while (this.pos < this.src.length) {
      const c = this.src[this.pos];
      if ((c === "<" || c === ">") && this.src[this.pos + 1] === "(") {
        this.pos += 2;
        command.subs.push(this.parseList(true));
        text += SUB_PLACEHOLDER;
        dynamic = true;
        continue;
      }
      if (WORD_END.has(c)) break;
      if (c === "\\") {
        if (this.src[this.pos + 1] !== "\n") text += this.src[this.pos + 1] ?? "";
        this.pos += 2;
      } else if (c === "'") {
        text += this.readSingleQuoted(false);
      } else if (this.startsWith("$'")) {
        this.pos += 1;
        text += this.readSingleQuoted(true);
      } else if (c === '"') {
        const quoted = this.readDoubleQuoted(command);
        text += quoted.text;
        dynamic ||= quoted.dynamic;
      } else {
        const expansion = this.readExpansion(command);
        dynamic ||= expansion !== null || c === "$";
        text += expansion ?? c;
        if (expansion === null) this.pos += 1;
      }
    }
    return { text, dynamic };
  }

  readSingleQuoted(ansiC) {
    let text = "";
    this.pos += 1;
    while (this.pos < this.src.length && this.src[this.pos] !== "'") {
      if (ansiC && this.src[this.pos] === "\\") {
        this.pos += 1;
        text += { n: "\n", t: "\t" }[this.src[this.pos]] ?? this.src[this.pos] ?? "";
      } else {
        text += this.src[this.pos];
      }
      this.pos += 1;
    }
    if (this.pos >= this.src.length) this.incomplete = true;
    this.pos += 1;
    return text;
  }

  readDoubleQuoted(command) {
    let text = "";
    let dynamic = false;
    this.pos += 1;
    while (this.pos < this.src.length && this.src[this.pos] !== '"') {
      const c = this.src[this.pos];
      if (c === "\\" && /[$`"\\\n]/.test(this.src[this.pos + 1] ?? "")) {
        if (this.src[this.pos + 1] !== "\n") text += this.src[this.pos + 1];
        this.pos += 2;
        continue;
      }
      const expansion = this.readExpansion(command);
      dynamic ||= expansion !== null || c === "$";
      text += expansion ?? c;
      if (expansion === null) this.pos += 1;
    }
    if (this.pos >= this.src.length) this.incomplete = true;
    this.pos += 1;
    return { text, dynamic };
  }
}

function newCommand() {
  return { words: [], subs: [], stdin: null, group: null };
}

function isEmpty(command) {
  return command.words.length === 0 && command.subs.length === 0 && command.stdin === null && command.group === null;
}

// `incomplete` means a quote, substitution or here-document never closed, so `list` may be wrong.
export function parseShell(src) {
  const parser = new Parser(src);
  const list = parser.parseList(false);
  return { list, incomplete: parser.incomplete };
}
