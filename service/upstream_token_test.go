package service

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"testing"

	"github.com/QuantumNous/new-api/model"
	"github.com/stretchr/testify/require"
)

func TestCreateUpstreamToken(t *testing.T) {
	const origin = "https://example.com"
	const secret = "synthetic-never-log"
	receipt := UpstreamTokenReceipt{Origin: origin, Name: "specific", Group: "group", Key: secret}
	calls := 0
	client := &UpstreamClient{Origin: origin, Issue: func(ctx context.Context, name, group string) (UpstreamTokenReceipt, error) {
		calls++
		require.Equal(t, receipt.Name, name)
		require.Equal(t, receipt.Group, group)
		return receipt, nil
	}}
	ctx := context.Background()
	for _, bad := range []string{"http://example.com", "https://other@example.com", "https://example.com/path", "https://example.com?query"} {
		client.Origin = bad
		_, err := CreateUpstreamToken(ctx, client, receipt.Name, receipt.Group)
		require.Error(t, err)
	}
	client.Origin = origin
	cancelled, cancel := context.WithCancel(ctx)
	cancel()
	_, err := CreateUpstreamToken(cancelled, client, receipt.Name, receipt.Group)
	require.ErrorIs(t, err, context.Canceled)
	require.Zero(t, calls)
	token, err := CreateUpstreamToken(ctx, client, receipt.Name, receipt.Group)
	require.NoError(t, err)
	require.Equal(t, 1, calls)
	for _, v := range []any{receipt, token} {
		b, err := json.Marshal(v)
		require.NoError(t, err)
		require.NotContains(t, string(b)+fmt.Sprintf("%+v %#v", v, v), secret)
	}
	require.Error(t, token.BindDraft(model.Channel{BaseURL: new(string)}))
	receipt.Key = "masked***"
	_, err = CreateUpstreamToken(ctx, client, receipt.Name, receipt.Group)
	require.Error(t, err)
	receipt.Key, receipt.Origin = secret, "https://another.example.com"
	_, err = CreateUpstreamToken(ctx, client, receipt.Name, receipt.Group)
	require.Error(t, err)
	client.Issue = func(context.Context, string, string) (UpstreamTokenReceipt, error) {
		calls++
		return UpstreamTokenReceipt{}, errors.New(secret)
	}
	_, err = CreateUpstreamToken(ctx, client, receipt.Name, receipt.Group)
	require.Error(t, err)
	require.NotContains(t, err.Error(), secret)
	require.Equal(t, 4, calls)
}
