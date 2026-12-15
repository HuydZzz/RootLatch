// Package otlpmetricgrpc stands in for the OpenTelemetry exporter of the same
// name, which a gno.land node uses to send its metrics away and which would
// carry a whole gRPC client into the page. The practice chain sends nothing
// anywhere, so New only says so.
package otlpmetricgrpc

import (
	"context"
	"errors"

	"go.opentelemetry.io/otel/sdk/metric"
)

type Option struct{}

func WithEndpoint(string) Option { return Option{} }
func WithInsecure() Option       { return Option{} }

func New(context.Context, ...Option) (metric.Exporter, error) {
	return nil, errors.New("otlpmetricgrpc: the practice chain sends no metrics")
}
