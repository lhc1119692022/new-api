package common

import (
	"math"

	"github.com/shopspring/decimal"
)

// RoundUpSellingPrice rounds a non-negative amount up to a multiple of five
// last-place units (e.g. 0.005 at precision 3). Invalid inputs return NaN.
func RoundUpSellingPrice(price float64, precision int) float64 {
	if price < 0 || math.IsNaN(price) || math.IsInf(price, 0) || precision < 0 {
		return math.NaN()
	}
	// The shortest decimal representation of a float64 never needs more
	// than 324 fractional places. Finer scales cannot move the input.
	if precision > 324 || price == 0 {
		return price
	}
	// Multiplication by 0.2 is exact in decimal, including at a step boundary.
	scale := int32(precision)
	steps := decimal.NewFromFloat(price).Mul(decimal.New(2, scale-1)).Ceil()
	rounded, _ := steps.Mul(decimal.New(5, -scale)).Float64()
	return rounded
}
