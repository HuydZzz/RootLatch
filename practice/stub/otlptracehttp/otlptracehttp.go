// Package otlptracehttp stands in for the OpenTelemetry exporter of the same
// name, which a gno.land node uses to send its traces away. The practice chain
// sends nothing anywhere, so New only says so.
package otlptracehttp

import (
	"context"
	"errors"

	"go.opentelemetry.io/otel/sdk/trace"
)

type Option struct{}

func WithEndpointURL(string) Option { return Option{} }

func New(context.Context, ...Option) (trace.SpanExporter, error) {
	return nil, errors.New("otlptracehttp: the practice chain sends no traces")
}
