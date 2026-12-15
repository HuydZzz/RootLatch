// Package otlpmetrichttp stands in for the OpenTelemetry exporter of the same
// name, which a gno.land node uses to send its metrics away. The practice chain
// sends nothing anywhere, so New only says so.
package otlpmetrichttp

import (
	"context"
	"errors"

	"go.opentelemetry.io/otel/sdk/metric"
)

type Option struct{}

func WithEndpointURL(string) Option { return Option{} }

func New(context.Context, ...Option) (metric.Exporter, error) {
	return nil, errors.New("otlpmetrichttp: the practice chain sends no metrics")
}
