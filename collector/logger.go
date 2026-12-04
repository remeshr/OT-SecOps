package main

import (
	"fmt"
	"io"
	"os"
	"path/filepath"
	"sync"
	"time"
)

// Logger writes to a size-rotated file (and optionally the console).
type Logger struct {
	mu      sync.Mutex
	f       *os.File
	console bool
	path    string
}

const maxLogBytes = 5 * 1024 * 1024

func newLogger(_ LocalConfig, console bool) *Logger {
	l := &Logger{console: console, path: logPath()}
	_ = os.MkdirAll(filepath.Dir(l.path), 0o700)
	l.open()
	return l
}

func (l *Logger) open() {
	f, err := os.OpenFile(l.path, os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0o600)
	if err == nil {
		l.f = f
	}
}

func (l *Logger) rotate() {
	if l.f == nil {
		return
	}
	if st, err := l.f.Stat(); err == nil && st.Size() > maxLogBytes {
		l.f.Close()
		_ = os.Remove(l.path + ".2")
		_ = os.Rename(l.path+".1", l.path+".2")
		_ = os.Rename(l.path, l.path+".1")
		l.open()
	}
}

func (l *Logger) write(level, format string, args ...any) {
	l.mu.Lock()
	defer l.mu.Unlock()
	line := fmt.Sprintf("%s [%s] %s\n", time.Now().Format(time.RFC3339), level, fmt.Sprintf(format, args...))
	var w []io.Writer
	if l.f != nil {
		w = append(w, l.f)
	}
	if l.console {
		w = append(w, os.Stdout)
	}
	for _, x := range w {
		_, _ = io.WriteString(x, line)
	}
	l.rotate()
}

func (l *Logger) Info(f string, a ...any)  { l.write("INFO", f, a...) }
func (l *Logger) Warn(f string, a ...any)  { l.write("WARN", f, a...) }
func (l *Logger) Error(f string, a ...any) { l.write("ERROR", f, a...) }
