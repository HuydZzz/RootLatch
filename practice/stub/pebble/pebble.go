// Package pebble stands in for github.com/cockroachdb/pebble, the database a
// gno.land node keeps on disk, which does not compile for the browser. The
// chain of the practice page keeps its state in memory and never opens a
// database, so nothing here does any work: Open says so.
package pebble

import (
	"errors"
	"io"
)

var (
	ErrNotFound = errors.New("pebble: not found")
	errStub     = errors.New("pebble: a chain in a page keeps no database on disk")

	Sync   = &WriteOptions{Sync: true}
	NoSync = &WriteOptions{}
)

type (
	WriteOptions struct{ Sync bool }
	IterOptions  struct{ LowerBound, UpperBound []byte }
	Options      struct {
		Cache        *Cache
		MemTableSize uint64
	}
	Cache    struct{}
	DB       struct{}
	Batch    struct{}
	Iterator struct{}
	Snapshot struct{}
)

func NewCache(int64) *Cache { return &Cache{} }
func (*Cache) Unref()       {}

func Open(string, *Options) (*DB, error) { return nil, errStub }

func (*DB) Get([]byte) ([]byte, io.Closer, error)     { return nil, nil, errStub }
func (*DB) Set(_, _ []byte, _ *WriteOptions) error    { return errStub }
func (*DB) Delete([]byte, *WriteOptions) error        { return errStub }
func (*DB) Close() error                              { return nil }
func (*DB) NewBatch() *Batch                          { return &Batch{} }
func (*DB) NewBatchWithSize(int) *Batch               { return &Batch{} }
func (*DB) NewIter(*IterOptions) (*Iterator, error)   { return nil, errStub }
func (*DB) NewSnapshot() *Snapshot                    { return &Snapshot{} }
func (*Batch) Set(_, _ []byte, _ *WriteOptions) error { return errStub }
func (*Batch) Delete([]byte, *WriteOptions) error     { return errStub }
func (*Batch) Commit(*WriteOptions) error             { return errStub }
func (*Batch) Close() error                           { return nil }
func (*Batch) Len() int                               { return 0 }

func (*Iterator) First() bool        { return false }
func (*Iterator) Last() bool         { return false }
func (*Iterator) SeekGE([]byte) bool { return false }
func (*Iterator) Next() bool         { return false }
func (*Iterator) Prev() bool         { return false }
func (*Iterator) Valid() bool        { return false }
func (*Iterator) Key() []byte        { return nil }
func (*Iterator) Value() []byte      { return nil }
func (*Iterator) Error() error       { return errStub }
func (*Iterator) Close() error       { return nil }

func (*Snapshot) Get([]byte) ([]byte, io.Closer, error)   { return nil, nil, errStub }
func (*Snapshot) NewIter(*IterOptions) (*Iterator, error) { return nil, errStub }
func (*Snapshot) Close() error                            { return nil }
